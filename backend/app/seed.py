import csv
import os
from collections import defaultdict
from datetime import date
from pathlib import Path

from dateutil import parser
from sqlmodel import Session, delete, func, select

from .models import Client, Product, StockSnapshot, Transaction

ROOT_DIR = Path(__file__).resolve().parents[2]
CLIENTS_CSV = ROOT_DIR / "data" / "clients.csv"
PRODUCTS_CSV = ROOT_DIR / "data" / "products.csv"
STOCKS_CSV = ROOT_DIR / "data" / "stocks.csv"
TRANSACTIONS_CSV = ROOT_DIR / "data" / "transactions.csv"
DEFAULT_MAX_ROWS = 0


def _parse_date(value: str) -> date:
    return parser.parse(value).date()


def _parse_int(value: str) -> int:
    return int(value)


def _parse_quantity(value: str) -> int:
    return int(float(value))


def _normalize_gender(value: str | None) -> str:
    if value == "F":
        return "F"
    return "M"


def _normalize_universe(value: str | None) -> str:
    if value == "Women":
        return "Women"
    return "Men"


def seed_dimension_tables_if_empty(session: Session) -> int:
    existing_client = session.exec(select(Client.id).limit(1)).first()
    existing_product = session.exec(select(Product.id).limit(1)).first()
    existing_stock = session.exec(select(StockSnapshot.id).limit(1)).first()
    if existing_client is not None and existing_product is not None and existing_stock is not None:
        return 0

    inserted = 0

    if existing_client is None and CLIENTS_CSV.exists():
        with CLIENTS_CSV.open("r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                try:
                    record = Client(
                        client_id=_parse_int(row["ClientID"]),
                        client_segment=row.get("ClientSegment", "PROSPECT"),
                        client_country=row.get("ClientCountry", "USA"),
                        client_gender=_normalize_gender(row.get("ClientGender")),
                        age=_parse_int(row["Age"]) if row.get("Age") else 35,
                    )
                except (KeyError, ValueError, TypeError):
                    continue
                session.add(record)
                inserted += 1
                if inserted % 5000 == 0:
                    session.commit()
        session.commit()

    if existing_product is None and PRODUCTS_CSV.exists():
        with PRODUCTS_CSV.open("r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                try:
                    record = Product(
                        product_id=_parse_int(row["ProductID"]),
                        category=row.get("Category", "General"),
                        family_level1=row.get("FamilyLevel1", "Unknown"),
                        universe=_normalize_universe(row.get("Universe")),
                    )
                except (KeyError, ValueError, TypeError):
                    continue
                session.add(record)
                inserted += 1
                if inserted % 5000 == 0:
                    session.commit()
        session.commit()

    if existing_stock is None and STOCKS_CSV.exists():
        qty_by_country_product: dict[tuple[str, int], int] = defaultdict(int)
        with STOCKS_CSV.open("r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                try:
                    product_id = _parse_int(row["ProductID"])
                    country = row.get("StoreCountry", "USA")
                    qty = _parse_quantity(row.get("Quantity", "0"))
                except (KeyError, ValueError, TypeError):
                    continue
                qty_by_country_product[(country, product_id)] += qty

        for (country, product_id), qty in qty_by_country_product.items():
            session.add(
                StockSnapshot(
                    product_id=product_id,
                    store_country=country,
                    quantity=qty,
                )
            )
            inserted += 1
            if inserted % 5000 == 0:
                session.commit()
        session.commit()

    return inserted


def seed_transactions_if_empty(session: Session) -> int:
    existing = session.exec(select(Transaction.id).limit(1)).first()
    if existing is not None:
        return 0

    if not TRANSACTIONS_CSV.exists():
        return 0

    max_rows = int(os.getenv("SEED_MAX_ROWS", str(DEFAULT_MAX_ROWS)))
    inserted = 0

    with TRANSACTIONS_CSV.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            try:
                transaction = Transaction(
                    client_id=_parse_int(row["ClientID"]),
                    product_id=_parse_int(row["ProductID"]),
                    store_id=_parse_int(row["StoreID"]),
                    sale_date=_parse_date(row["SaleTransactionDate"]),
                    quantity=_parse_quantity(row.get("Quantity", "1")),
                    sales_net_amount_eur=float(row["SalesNetAmountEuro"]),
                )
            except (KeyError, ValueError, TypeError):
                continue

            session.add(transaction)
            inserted += 1

            if inserted % 5000 == 0:
                session.commit()

            if max_rows > 0 and inserted >= max_rows:
                break

    session.commit()
    return inserted


def _count_csv_data_rows(path: Path) -> int:
    if not path.exists():
        return 0
    with path.open("r", encoding="utf-8", newline="") as f:
        # Subtract header line if present.
        return max(0, sum(1 for _ in f) - 1)


def repair_transactions_if_truncated(session: Session) -> int:
    tx_count = int(session.exec(select(func.count(Transaction.id))).one() or 0)
    if tx_count == 0 or not TRANSACTIONS_CSV.exists():
        return 0

    # Do not scan large CSV files at startup; only run this repair when expected row
    # count is explicitly configured.
    raw_expected_rows = os.getenv("TRANSACTIONS_EXPECTED_ROWS")
    if not raw_expected_rows:
        return 0

    try:
        expected_rows = int(raw_expected_rows)
    except (TypeError, ValueError):
        return 0

    if expected_rows <= 0 or tx_count >= expected_rows:
        return 0

    session.exec(delete(Transaction))
    session.commit()
    return seed_transactions_if_empty(session)


def repair_transactions_if_client_mismatch(session: Session) -> int:
    tx_count = session.exec(select(func.count(Transaction.id))).one() or 0
    if tx_count == 0:
        return 0

    sample_client_rows = session.exec(
        select(Transaction.client_id)
        .group_by(Transaction.client_id)
        .order_by(func.count(Transaction.id).desc())
        .limit(300)
    ).all()

    if not sample_client_rows:
        return 0

    matched_clients = session.exec(
        select(func.count(Client.id)).where(Client.client_id.in_(sample_client_rows))
    ).one() or 0

    match_ratio = matched_clients / max(1, len(sample_client_rows))
    if match_ratio >= 0.05:
        return 0

    session.exec(delete(Transaction))
    session.commit()
    return seed_transactions_if_empty(session)
