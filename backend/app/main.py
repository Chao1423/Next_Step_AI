from datetime import date, timedelta
from statistics import median

from fastapi import Depends, FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlmodel import Session, func, select

from .database import create_db_and_tables, engine, get_session
from .models import Client, Product, StockSnapshot, Transaction
from .seed import (
    repair_transactions_if_client_mismatch,
    repair_transactions_if_truncated,
    seed_dimension_tables_if_empty,
    seed_transactions_if_empty,
)

app = FastAPI(title="Data Dashboard API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
def on_startup() -> None:
    create_db_and_tables()
    with Session(engine) as session:
        seed_dimension_tables_if_empty(session)
        seed_transactions_if_empty(session)
        repair_transactions_if_client_mismatch(session)
        repair_transactions_if_truncated(session)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/")
def root() -> dict[str, str]:
    return {
        "message": "Data Dashboard API is running.",
        "docs": "/docs",
        "health": "/api/health",
    }


@app.get("/favicon.ico", include_in_schema=False)
def favicon() -> Response:
    return Response(status_code=204)


@app.get("/api/overview")
def overview(session: Session = Depends(get_session)) -> dict[str, float | int | None]:
    total_revenue = session.exec(select(func.sum(Transaction.sales_net_amount_eur))).one() or 0.0
    total_quantity = session.exec(select(func.sum(Transaction.quantity))).one() or 0
    transaction_count = session.exec(select(func.count(Transaction.id))).one() or 0
    unique_clients = session.exec(select(func.count(func.distinct(Transaction.client_id)))).one() or 0

    return {
        "total_revenue": round(float(total_revenue), 2),
        "total_quantity": int(total_quantity),
        "transaction_count": int(transaction_count),
        "unique_clients": int(unique_clients),
    }


@app.get("/api/sales-trend")
def sales_trend(
    start_date: date | None = None,
    end_date: date | None = None,
    session: Session = Depends(get_session),
) -> list[dict[str, str | float | int]]:
    stmt = (
        select(
            Transaction.sale_date,
            func.sum(Transaction.sales_net_amount_eur),
            func.sum(Transaction.quantity),
            func.count(Transaction.id),
        )
        .group_by(Transaction.sale_date)
        .order_by(Transaction.sale_date)
    )

    if start_date:
        stmt = stmt.where(Transaction.sale_date >= start_date)
    if end_date:
        stmt = stmt.where(Transaction.sale_date <= end_date)

    rows = session.exec(stmt).all()
    return [
        {
            "date": sale_date.isoformat(),
            "revenue": round(float(revenue or 0), 2),
            "quantity": int(quantity or 0),
            "transactions": int(tx_count or 0),
        }
        for sale_date, revenue, quantity, tx_count in rows
    ]


@app.get("/api/control-tower-data")
def control_tower_data(
    max_clients: int = 80,
    max_transactions: int = 8000,
    session: Session = Depends(get_session),
) -> dict[str, list[dict[str, str | int | float]]]:
    max_clients = max(10, min(max_clients, 150))
    max_transactions = max(1000, min(max_transactions, 20000))
    recent_client_rows = session.exec(
        select(Transaction.client_id)
        .order_by(Transaction.sale_date.desc(), Transaction.id.desc())
        .limit(max_transactions * 4)
    ).all()
    selected_client_ids: list[int] = []
    seen_clients: set[int] = set()
    for client_id in recent_client_rows:
        if client_id in seen_clients:
            continue
        seen_clients.add(client_id)
        selected_client_ids.append(client_id)
        if len(selected_client_ids) >= max_clients:
            break

    if len(selected_client_ids) < max_clients:
        fallback_rows = session.exec(
            select(Transaction.client_id)
            .group_by(Transaction.client_id)
            .order_by(func.max(Transaction.sale_date).desc())
            .limit(max_clients)
        ).all()
        for client_id in fallback_rows:
            if client_id in seen_clients:
                continue
            seen_clients.add(client_id)
            selected_client_ids.append(client_id)
            if len(selected_client_ids) >= max_clients:
                break
    client_id_set = set(selected_client_ids)

    if not selected_client_ids:
        return {"clients": [], "products": [], "stocks": [], "transactions": []}

    transactions_rows = session.exec(
        select(Transaction)
        .where(Transaction.client_id.in_(selected_client_ids))
        .order_by(Transaction.sale_date.desc())
        .limit(max_transactions)
    ).all()

    product_id_set = {tx.product_id for tx in transactions_rows}
    product_ids = list(product_id_set)

    avg_price_map = {
        product_id: round(float(avg_price or 0.0), 2)
        for product_id, avg_price in session.exec(
            select(Transaction.product_id, func.avg(Transaction.sales_net_amount_eur))
            .where(Transaction.product_id.in_(product_ids))
            .group_by(Transaction.product_id)
        ).all()
    }

    client_records = session.exec(select(Client).where(Client.client_id.in_(selected_client_ids))).all()
    client_by_id = {c.client_id: c for c in client_records}
    clients = [
        {
            "ClientID": str(cid),
            "ClientSegment": client_by_id[cid].client_segment if cid in client_by_id else "PROSPECT",
            "ClientCountry": client_by_id[cid].client_country if cid in client_by_id else "USA",
            "ClientGender": client_by_id[cid].client_gender if cid in client_by_id else "M",
            "Age": int(client_by_id[cid].age) if cid in client_by_id else 35,
        }
        for cid in selected_client_ids
    ]

    product_records = session.exec(select(Product).where(Product.product_id.in_(product_ids))).all()
    product_by_id = {p.product_id: p for p in product_records}
    products = [
        {
            "ProductID": str(pid),
            "Category": product_by_id[pid].category if pid in product_by_id else "General",
            "FamilyLevel1": product_by_id[pid].family_level1 if pid in product_by_id else f"Product-{str(pid)[-4:]}",
            "Universe": product_by_id[pid].universe if pid in product_by_id else "Men",
            "Price": avg_price_map.get(pid, 50.0),
        }
        for pid in product_ids
    ]

    stock_records = session.exec(select(StockSnapshot).where(StockSnapshot.product_id.in_(product_ids))).all()
    stocks = [
        {
            "StoreCountry": stock.store_country,
            "ProductID": str(stock.product_id),
            "Quantity": int(stock.quantity),
        }
        for stock in stock_records
    ]

    transactions = [
        {
            "ClientID": str(tx.client_id),
            "ProductID": str(tx.product_id),
            "Date": tx.sale_date.isoformat(),
            "Quantity": int(tx.quantity),
            "SalesNetAmountEuro": round(float(tx.sales_net_amount_eur or 0.0), 2),
        }
        for tx in transactions_rows
    ]

    return {
        "clients": clients,
        "products": products,
        "stocks": stocks,
        "transactions": transactions,
    }


@app.get("/api/analysis-kpis")
def analysis_kpis(
    days: int = 90,
    country: str = "ALL",
    segment: str = "ALL",
    session: Session = Depends(get_session),
) -> dict[str, float | int | str]:
    days = max(30, min(days, 180))
    has_client_filters = country != "ALL" or segment != "ALL"

    latest_date = session.exec(select(func.max(Transaction.sale_date))).one()
    earliest_date = session.exec(select(func.min(Transaction.sale_date))).one()
    if latest_date is None or earliest_date is None:
        return {
            "latest_date": "",
            "earliest_date": "",
            "days": days,
            "country": country,
            "segment": segment,
            "revenue_current": 0.0,
            "revenue_previous": 0.0,
            "revenue_change_pct": 0.0,
            "churn_threshold_days": 180,
            "clients_total": 0,
            "clients_eligible": 0,
            "clients_churned": 0,
            "churn_rate": 0.0,
            "repeat_rate": 0.0,
            "stock_alerts": 0,
            "transactions_current": 0,
        }

    current_start = latest_date.fromordinal(latest_date.toordinal() - days + 1)
    previous_end = current_start.fromordinal(current_start.toordinal() - 1)
    previous_start = previous_end.fromordinal(previous_end.toordinal() - days + 1)

    if has_client_filters:
        revenue_sql = text(
            """
            SELECT
              COALESCE(SUM(CASE WHEN t.sale_date >= :current_start AND t.sale_date <= :latest_date THEN t.sales_net_amount_eur ELSE 0 END), 0) AS revenue_current,
              COALESCE(SUM(CASE WHEN t.sale_date >= :previous_start AND t.sale_date <= :previous_end THEN t.sales_net_amount_eur ELSE 0 END), 0) AS revenue_previous,
              SUM(CASE WHEN t.sale_date >= :current_start AND t.sale_date <= :latest_date THEN 1 ELSE 0 END) AS tx_current
            FROM "transaction" AS t
            JOIN "client" AS c ON c.client_id = t.client_id
            WHERE (:country = 'ALL' OR c.client_country = :country)
              AND (:segment = 'ALL' OR c.client_segment = :segment)
            """
        )
        revenue_row = session.exec(
            revenue_sql,
            params={
                "current_start": current_start.isoformat(),
                "latest_date": latest_date.isoformat(),
                "previous_start": previous_start.isoformat(),
                "previous_end": previous_end.isoformat(),
                "country": country,
                "segment": segment,
            },
        ).first()
    else:
        revenue_sql = text(
            """
            SELECT
              COALESCE(SUM(CASE WHEN sale_date >= :current_start AND sale_date <= :latest_date THEN sales_net_amount_eur ELSE 0 END), 0) AS revenue_current,
              COALESCE(SUM(CASE WHEN sale_date >= :previous_start AND sale_date <= :previous_end THEN sales_net_amount_eur ELSE 0 END), 0) AS revenue_previous,
              SUM(CASE WHEN sale_date >= :current_start AND sale_date <= :latest_date THEN 1 ELSE 0 END) AS tx_current
            FROM "transaction"
            """
        )
        revenue_row = session.exec(
            revenue_sql,
            params={
                "current_start": current_start.isoformat(),
                "latest_date": latest_date.isoformat(),
                "previous_start": previous_start.isoformat(),
                "previous_end": previous_end.isoformat(),
            },
        ).first()
    revenue_current = float(revenue_row[0] or 0.0)
    revenue_previous = float(revenue_row[1] or 0.0)
    transactions_current = int(revenue_row[2] or 0)
    revenue_change_pct = (
        ((revenue_current - revenue_previous) / revenue_previous) * 100
        if revenue_previous > 0
        else (100.0 if revenue_current > 0 else 0.0)
    )

    churn_threshold_days = 365
    churn_cutoff = latest_date.fromordinal(latest_date.toordinal() - churn_threshold_days)
    churn_sql = text(
        """
        WITH tx_by_client AS (
            SELECT
                t.client_id AS client_id,
                MIN(t.sale_date) AS first_tx,
                MAX(t.sale_date) AS last_tx,
                COUNT(*) AS tx_count
            FROM "transaction" AS t
            GROUP BY t.client_id
        ),
        filtered AS (
            SELECT
                c.client_id AS client_id,
                c.client_segment AS client_segment,
                tx.first_tx AS first_tx,
                tx.last_tx AS last_tx,
                COALESCE(tx.tx_count, 0) AS tx_count
            FROM "client" AS c
            LEFT JOIN tx_by_client AS tx ON tx.client_id = c.client_id
            WHERE (:country = 'ALL' OR c.client_country = :country)
              AND (:segment = 'ALL' OR c.client_segment = :segment)
        )
        SELECT
            SUM(CASE WHEN first_tx IS NOT NULL THEN 1 ELSE 0 END) AS clients_total,
            SUM(CASE WHEN first_tx IS NOT NULL THEN 1 ELSE 0 END) AS clients_eligible,
            SUM(
                CASE
                    WHEN first_tx IS NOT NULL
                      AND (last_tx < :churn_cutoff OR client_segment = 'INACTIVE_1Y')
                    THEN 1
                    ELSE 0
                END
            ) AS clients_churned,
            SUM(
                CASE
                    WHEN first_tx IS NOT NULL
                      AND tx_count >= 2
                    THEN 1
                    ELSE 0
                END
            ) AS clients_repeat
        FROM filtered
        """
    )
    churn_row = session.exec(
        churn_sql,
        params={
            "country": country,
            "segment": segment,
            "churn_cutoff": churn_cutoff.isoformat(),
        },
    ).first()

    clients_total = int(churn_row[0] or 0)
    clients_eligible = int(churn_row[1] or 0)
    clients_churned = int(churn_row[2] or 0)

    churn_rate = (clients_churned / clients_eligible * 100) if clients_eligible > 0 else 0.0
    repeat_eligible = 0
    clients_repeat = 0
    if has_client_filters:
        repeat_sql = text(
            """
            WITH tx_by_client AS (
                SELECT t.client_id AS client_id, COUNT(*) AS tx_count
                FROM "transaction" AS t
                GROUP BY t.client_id
            )
            SELECT
                COUNT(*) AS clients_eligible,
                SUM(CASE WHEN tx.tx_count >= 2 THEN 1 ELSE 0 END) AS clients_repeat
            FROM tx_by_client AS tx
            JOIN "client" AS c ON c.client_id = tx.client_id
            WHERE (:country = 'ALL' OR c.client_country = :country)
              AND (:segment = 'ALL' OR c.client_segment = :segment)
            """
        )
        repeat_row = session.exec(
            repeat_sql,
            params={
                "country": country,
                "segment": segment,
            },
        ).first()
        repeat_eligible = int(repeat_row[0] or 0)
        clients_repeat = int(repeat_row[1] or 0)
    else:
        repeat_sql = text(
            """
            WITH tx_by_client AS (
                SELECT t.client_id AS client_id, COUNT(*) AS tx_count
                FROM "transaction" AS t
                GROUP BY t.client_id
            )
            SELECT
                COUNT(*) AS clients_eligible,
                SUM(CASE WHEN tx_count >= 2 THEN 1 ELSE 0 END) AS clients_repeat
            FROM tx_by_client
            """
        )
        repeat_row = session.exec(repeat_sql).first()
        repeat_eligible = int(repeat_row[0] or 0)
        clients_repeat = int(repeat_row[1] or 0)

    repeat_rate = (clients_repeat / repeat_eligible * 100) if repeat_eligible > 0 else 0.0

    if has_client_filters:
        active_products_sql = text(
            """
            SELECT DISTINCT t.product_id
            FROM "transaction" AS t
            JOIN "client" AS c ON c.client_id = t.client_id
            WHERE t.sale_date >= :current_start
              AND t.sale_date <= :latest_date
              AND (:country = 'ALL' OR c.client_country = :country)
              AND (:segment = 'ALL' OR c.client_segment = :segment)
            """
        )
        active_product_rows = session.exec(
            active_products_sql,
            params={
                "current_start": current_start.isoformat(),
                "latest_date": latest_date.isoformat(),
                "country": country,
                "segment": segment,
            },
        ).all()
    else:
        active_products_sql = text(
            """
            SELECT DISTINCT t.product_id
            FROM "transaction" AS t
            WHERE t.sale_date >= :current_start
              AND t.sale_date <= :latest_date
            """
        )
        active_product_rows = session.exec(
            active_products_sql,
            params={
                "current_start": current_start.isoformat(),
                "latest_date": latest_date.isoformat(),
            },
        ).all()
    active_products = [int(row[0]) if not isinstance(row, int) else row for row in active_product_rows]

    stock_alerts = 0
    if active_products:
        if country == "ALL":
            stock_rows = session.exec(
                select(StockSnapshot.product_id, func.sum(StockSnapshot.quantity))
                .where(StockSnapshot.product_id.in_(active_products))
                .group_by(StockSnapshot.product_id)
            ).all()
            qty_by_product = {int(row[0]): int(row[1] or 0) for row in stock_rows}
            for pid in active_products:
                if qty_by_product.get(pid, 0) == 0:
                    stock_alerts += 1
        else:
            stock_rows = session.exec(
                select(StockSnapshot.product_id, func.sum(StockSnapshot.quantity))
                .where(StockSnapshot.product_id.in_(active_products))
                .where(StockSnapshot.store_country == country)
                .group_by(StockSnapshot.product_id)
            ).all()
            qty_by_product = {int(row[0]): int(row[1] or 0) for row in stock_rows}
            for pid in active_products:
                if qty_by_product.get(pid, 0) == 0:
                    stock_alerts += 1

    return {
        "latest_date": latest_date.isoformat(),
        "earliest_date": earliest_date.isoformat(),
        "days": days,
        "country": country,
        "segment": segment,
        "revenue_current": round(revenue_current, 2),
        "revenue_previous": round(revenue_previous, 2),
        "revenue_change_pct": round(revenue_change_pct, 2),
        "churn_threshold_days": churn_threshold_days,
        "clients_total": clients_total,
        "clients_eligible": clients_eligible,
        "clients_churned": clients_churned,
        "churn_rate": round(churn_rate, 2),
        "repeat_rate": round(repeat_rate, 2),
        "stock_alerts": int(stock_alerts),
        "transactions_current": transactions_current,
    }


@app.get("/api/analysis-charts")
def analysis_charts(
    days: int = 90,
    country: str = "ALL",
    segment: str = "ALL",
    session: Session = Depends(get_session),
) -> dict[str, object]:
    days = max(30, min(days, 180))
    has_client_filters = country != "ALL" or segment != "ALL"

    latest_date = session.exec(select(func.max(Transaction.sale_date))).one()
    if latest_date is None:
        return {
            "latest_date": "",
            "days": days,
            "country": country,
            "segment": segment,
            "country_options": [],
            "segment_options": [],
            "qini_curve": [],
            "seasonality": [],
            "stockout_rate": [],
            "ai_drivers": [],
            "strategic_client_potential": [],
            "repurchase_cycle": [],
            "category_transition": {"categories": [], "matrix": []},
        }

    current_start = latest_date - timedelta(days=days - 1)
    params = {
        "current_start": current_start.isoformat(),
        "latest_date": latest_date.isoformat(),
        "country": country,
        "segment": segment,
    }

    country_options = [
        str(row[0])
        for row in session.exec(
            text('SELECT DISTINCT client_country FROM "client" ORDER BY client_country')
        ).all()
        if row and row[0] is not None
    ]
    segment_options = [
        str(row[0])
        for row in session.exec(
            text('SELECT DISTINCT client_segment FROM "client" ORDER BY client_segment')
        ).all()
        if row and row[0] is not None
    ]

    scoped_tx_cte = (
        """
        WITH scoped_tx AS (
            SELECT
                t.id AS tx_id,
                t.client_id AS client_id,
                t.product_id AS product_id,
                t.sale_date AS sale_date,
                t.sales_net_amount_eur AS sales_net_amount_eur
            FROM "transaction" AS t
            WHERE t.sale_date >= :current_start
              AND t.sale_date <= :latest_date
        )
        """
        if not has_client_filters
        else """
        WITH scoped_tx AS (
            SELECT
                t.id AS tx_id,
                t.client_id AS client_id,
                t.product_id AS product_id,
                t.sale_date AS sale_date,
                t.sales_net_amount_eur AS sales_net_amount_eur
            FROM "transaction" AS t
            JOIN "client" AS c ON c.client_id = t.client_id
            WHERE t.sale_date >= :current_start
              AND t.sale_date <= :latest_date
              AND (:country = 'ALL' OR c.client_country = :country)
              AND (:segment = 'ALL' OR c.client_segment = :segment)
        )
        """
    )

    # 1) Target Efficiency: Profit-Qini Curve (data-driven proxy on client value ranking)
    client_value_rows = session.exec(
        text(
            scoped_tx_cte
            + """
            SELECT client_id, COALESCE(SUM(sales_net_amount_eur), 0) AS value
            FROM scoped_tx
            GROUP BY client_id
            """
        ),
        params=params,
    ).all()
    client_values = sorted([float(row[1] or 0.0) for row in client_value_rows], reverse=True)
    total_clients = len(client_values)
    total_value = float(sum(client_values))
    prefix: list[float] = [0.0]
    for v in client_values:
        prefix.append(prefix[-1] + v)
    qini_curve: list[dict[str, float | str]] = []
    for step in range(0, 11):
        pct = step * 10
        take = int((pct / 100.0) * total_clients)
        model = prefix[take]
        random = total_value * (pct / 100.0)
        qini_curve.append({"name": f"{pct}%", "model": round(model, 2), "random": round(random, 2)})

    # 2) Seasonality (day of week)
    seasonality_rows = session.exec(
        text(
            scoped_tx_cte
            + """
            SELECT CAST(strftime('%w', sale_date) AS INTEGER) AS dow, COUNT(*) AS tx_count
            FROM scoped_tx
            GROUP BY dow
            """
        ),
        params=params,
    ).all()
    dow_counts = {int(row[0]): int(row[1]) for row in seasonality_rows}
    # Monday -> Sunday display
    seasonality = [
        {"name": "Mon", "value": dow_counts.get(1, 0)},
        {"name": "Tue", "value": dow_counts.get(2, 0)},
        {"name": "Wed", "value": dow_counts.get(3, 0)},
        {"name": "Thu", "value": dow_counts.get(4, 0)},
        {"name": "Fri", "value": dow_counts.get(5, 0)},
        {"name": "Sat", "value": dow_counts.get(6, 0)},
        {"name": "Sun", "value": dow_counts.get(0, 0)},
    ]

    # Shared active products set
    active_product_rows = session.exec(
        text(
            scoped_tx_cte
            + """
            SELECT DISTINCT product_id
            FROM scoped_tx
            """
        ),
        params=params,
    ).all()
    active_products = [int(row[0]) for row in active_product_rows if row and row[0] is not None]
    active_product_count = len(active_products)

    # 3) Stockout Rate
    stockout_countries = [country] if country != "ALL" else country_options
    stockout_rate: list[dict[str, float | str]] = []
    stock_alerts = 0
    if active_products:
        stock_by_country_rows = session.exec(
            text(
                scoped_tx_cte
                + """
                , active_products AS (
                    SELECT DISTINCT product_id FROM scoped_tx
                )
                SELECT
                    s.store_country AS store_country,
                    s.product_id AS product_id,
                    COALESCE(SUM(s.quantity), 0) AS qty
                FROM "stocksnapshot" AS s
                JOIN active_products AS ap ON ap.product_id = s.product_id
                GROUP BY s.store_country, s.product_id
                """
            ),
            params=params,
        ).all()
        qty_by_country_product: dict[tuple[str, int], int] = {
            (str(row[0]), int(row[1])): int(row[2] or 0) for row in stock_by_country_rows
        }
        global_qty_by_product: dict[int, int] = {}
        for (_, pid), qty in qty_by_country_product.items():
            global_qty_by_product[pid] = global_qty_by_product.get(pid, 0) + qty

        for ctry in stockout_countries:
            oos = 0
            for pid in active_products:
                qty = (
                    qty_by_country_product.get((ctry, pid), 0)
                    if country != "ALL"
                    else global_qty_by_product.get(pid, 0)
                )
                if qty == 0:
                    oos += 1
            if country == "ALL":
                stock_alerts = oos
            rate = (oos / active_product_count * 100) if active_product_count > 0 else 0.0
            stockout_rate.append({"name": ctry, "rate": round(rate, 2)})
        if country != "ALL":
            stock_alerts = int(round((stockout_rate[0]["rate"] / 100.0) * active_product_count))
    else:
        for ctry in stockout_countries:
            stockout_rate.append({"name": ctry, "rate": 0.0})

    # 4) AI Drivers
    driver_row = session.exec(
        text(
            scoped_tx_cte
            + """
            , tx_by_client AS (
                SELECT
                    client_id,
                    COUNT(*) AS tx_count,
                    MAX(sale_date) AS last_tx
                FROM scoped_tx
                GROUP BY client_id
            )
            SELECT
                COUNT(*) AS eligible,
                SUM(CASE WHEN tx_count >= 2 THEN 1 ELSE 0 END) AS repeaters,
                SUM(CASE WHEN julianday(:latest_date) - julianday(last_tx) <= 60 THEN 1 ELSE 0 END) AS recent_clients
            FROM tx_by_client
            """
        ),
        params=params,
    ).first()
    eligible_clients = int(driver_row[0] or 0)
    repeaters = int(driver_row[1] or 0)
    recent_clients = int(driver_row[2] or 0)
    repeat_rate = (repeaters / eligible_clients * 100) if eligible_clients > 0 else 0.0
    recent_rate = (recent_clients / eligible_clients * 100) if eligible_clients > 0 else 0.0
    stock_pressure = (stock_alerts / active_product_count * 100) if active_product_count > 0 else 0.0
    ai_drivers = [
        {"name": "Recency", "value": int(round((recent_rate / 100.0) * 10))},
        {"name": "Affinity", "value": int(round((repeat_rate / 100.0) * 10))},
        {"name": "Stock", "value": -int(round((stock_pressure / 100.0) * 10))},
    ]

    # 5) Strategic Client Potential
    client_agg_rows = session.exec(
        text(
            scoped_tx_cte
            + """
            SELECT
                client_id,
                COALESCE(SUM(sales_net_amount_eur), 0) AS spend,
                COUNT(*) AS tx_count,
                MAX(sale_date) AS last_tx
            FROM scoped_tx
            GROUP BY client_id
            """
        ),
        params=params,
    ).all()
    spends = [float(row[1] or 0.0) for row in client_agg_rows]
    spend_median = float(median(spends)) if spends else 0.0
    cash_rockets = 0
    hidden_treasures = 0
    newbies = 0
    general = 0
    for row in client_agg_rows:
        spend = float(row[1] or 0.0)
        tx_count = int(row[2] or 0)
        last_tx = row[3]
        if isinstance(last_tx, str):
            last_tx = date.fromisoformat(last_tx)
        recency_days = (
            (latest_date - last_tx).days if last_tx is not None else 999
        )
        if tx_count < 2:
            newbies += 1
        elif spend >= spend_median and recency_days <= 90:
            cash_rockets += 1
        elif spend >= spend_median:
            hidden_treasures += 1
        else:
            general += 1
    strategic_client_potential = [
        {"name": "Cash Rockets", "count": cash_rockets, "fill": "#10b981"},
        {"name": "Hidden Treasures", "count": hidden_treasures, "fill": "#f59e0b"},
        {"name": "Newbies", "count": newbies, "fill": "#3b82f6"},
        {"name": "General", "count": general, "fill": "#94a3b8"},
    ]

    # 6) Repurchase Cycle
    repurchase_row = session.exec(
        text(
            scoped_tx_cte
            + """
            , ordered AS (
                SELECT
                    client_id,
                    sale_date,
                    tx_id,
                    LAG(sale_date) OVER (PARTITION BY client_id ORDER BY sale_date, tx_id) AS prev_date
                FROM scoped_tx
            ),
            gaps AS (
                SELECT CAST(julianday(sale_date) - julianday(prev_date) AS INTEGER) AS gap_days
                FROM ordered
                WHERE prev_date IS NOT NULL
            )
            SELECT
                SUM(CASE WHEN gap_days <= 30 THEN 1 ELSE 0 END) AS b0_30,
                SUM(CASE WHEN gap_days > 30 AND gap_days <= 60 THEN 1 ELSE 0 END) AS b31_60,
                SUM(CASE WHEN gap_days > 60 AND gap_days <= 90 THEN 1 ELSE 0 END) AS b61_90,
                SUM(CASE WHEN gap_days > 90 THEN 1 ELSE 0 END) AS b90_plus
            FROM gaps
            """
        ),
        params=params,
    ).first()
    repurchase_cycle = [
        {"name": "0-30d", "count": int(repurchase_row[0] or 0)},
        {"name": "31-60d", "count": int(repurchase_row[1] or 0)},
        {"name": "61-90d", "count": int(repurchase_row[2] or 0)},
        {"name": "90d+", "count": int(repurchase_row[3] or 0)},
    ]

    # 7) Category Transition (Next Buy) matrix
    top_category_rows = session.exec(
        text(
            scoped_tx_cte
            + """
            SELECT p.category, COUNT(*) AS cnt
            FROM scoped_tx AS tx
            JOIN "product" AS p ON p.product_id = tx.product_id
            GROUP BY p.category
            ORDER BY cnt DESC
            LIMIT 8
            """
        ),
        params=params,
    ).all()
    categories = [str(row[0]) for row in top_category_rows if row and row[0] is not None]

    pair_rows = []
    if categories:
        category_list_sql = ",".join(["'" + c.replace("'", "''") + "'" for c in categories])
        pair_rows = session.exec(
            text(
                scoped_tx_cte
                + f"""
                , scoped_cat AS (
                    SELECT
                        tx.client_id AS client_id,
                        tx.sale_date AS sale_date,
                        tx.tx_id AS tx_id,
                        p.category AS category
                    FROM scoped_tx AS tx
                    JOIN "product" AS p ON p.product_id = tx.product_id
                    WHERE p.category IN ({category_list_sql})
                ),
                ordered AS (
                    SELECT
                        client_id,
                        category AS from_cat,
                        LEAD(category) OVER (PARTITION BY client_id ORDER BY sale_date, tx_id) AS to_cat
                    FROM scoped_cat
                )
                SELECT from_cat, to_cat, COUNT(*) AS cnt
                FROM ordered
                WHERE to_cat IS NOT NULL
                  AND to_cat IN ({category_list_sql})
                GROUP BY from_cat, to_cat
                """
            ),
            params=params,
        ).all()

    row_totals: dict[str, int] = {}
    pair_counts: dict[tuple[str, str], int] = {}
    for from_cat, to_cat, cnt in pair_rows:
        from_key = str(from_cat)
        to_key = str(to_cat)
        c = int(cnt or 0)
        pair_counts[(from_key, to_key)] = c
        row_totals[from_key] = row_totals.get(from_key, 0) + c
    matrix = []
    for from_cat in categories:
        total = row_totals.get(from_cat, 0)
        for to_cat in categories:
            cnt = pair_counts.get((from_cat, to_cat), 0)
            prob = (cnt / total) if total > 0 else 0.0
            matrix.append({"from": from_cat, "to": to_cat, "prob": round(prob, 4)})

    return {
        "latest_date": latest_date.isoformat(),
        "days": days,
        "country": country,
        "segment": segment,
        "country_options": country_options,
        "segment_options": segment_options,
        "qini_curve": qini_curve,
        "seasonality": seasonality,
        "stockout_rate": stockout_rate,
        "ai_drivers": ai_drivers,
        "strategic_client_potential": strategic_client_potential,
        "repurchase_cycle": repurchase_cycle,
        "category_transition": {"categories": categories, "matrix": matrix},
    }
