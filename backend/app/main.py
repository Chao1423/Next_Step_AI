from datetime import date, timedelta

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
                tx.client_id AS client_id,
                c.client_segment AS client_segment,
                tx.first_tx AS first_tx,
                tx.last_tx AS last_tx,
                tx.tx_count AS tx_count
            FROM tx_by_client AS tx
            LEFT JOIN "client" AS c ON c.client_id = tx.client_id
            WHERE (:country = 'ALL' OR c.client_country = :country)
              AND (:segment = 'ALL' OR c.client_segment = :segment)
        )
        SELECT
            COUNT(*) AS clients_total,
            COUNT(*) AS clients_eligible,
            SUM(
                CASE
                    WHEN last_tx < :churn_cutoff THEN 1 ELSE 0
                END
            ) AS clients_churned,
            SUM(
                CASE
                    WHEN tx_count >= 2 THEN 1 ELSE 0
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
            "revenue_concentration": [],
            "repurchase_timing": [],
            "loyalty_churn_balance": [],
            "category_preference": [],
            "next_purchase_transition": {"categories": [], "matrix": []},
            "stock_impact_conversion": [],
            "value_risk_opportunity": [],
            "action_insight": "No data available in selected scope.",
        }

    current_start = latest_date - timedelta(days=days - 1)
    previous_end = current_start - timedelta(days=1)
    previous_start = previous_end - timedelta(days=days - 1)
    churn_cutoff = latest_date - timedelta(days=365)
    params = {
        "current_start": current_start.isoformat(),
        "latest_date": latest_date.isoformat(),
        "previous_start": previous_start.isoformat(),
        "previous_end": previous_end.isoformat(),
        "churn_cutoff": churn_cutoff.isoformat(),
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

    # 1) Revenue concentration (client deciles)
    revenue_concentration_rows = session.exec(
        text(
            scoped_tx_cte
            + """
            , client_revenue AS (
                SELECT client_id, COALESCE(SUM(sales_net_amount_eur), 0) AS revenue
                FROM scoped_tx
                GROUP BY client_id
            ),
            ranked AS (
                SELECT
                    client_id,
                    revenue,
                    NTILE(10) OVER (ORDER BY revenue DESC) AS decile
                FROM client_revenue
            ),
            decile_revenue AS (
                SELECT decile, SUM(revenue) AS bucket_revenue
                FROM ranked
                GROUP BY decile
            ),
            total_revenue AS (
                SELECT COALESCE(SUM(bucket_revenue), 0) AS total_value
                FROM decile_revenue
            )
            SELECT
                decile,
                COALESCE(bucket_revenue, 0) AS bucket_revenue,
                CASE
                    WHEN total_value > 0 THEN (bucket_revenue * 100.0 / total_value)
                    ELSE 0
                END AS share_pct
            FROM decile_revenue
            CROSS JOIN total_revenue
            ORDER BY decile
            """
        ),
        params=params,
    ).all()
    decile_share_map = {int(row[0]): float(row[2] or 0.0) for row in revenue_concentration_rows}
    cumulative = 0.0
    revenue_concentration: list[dict[str, float | str]] = []
    for decile in range(1, 11):
        share = decile_share_map.get(decile, 0.0)
        cumulative += share
        revenue_concentration.append(
            {
                "name": f"D{decile}",
                "share_pct": round(share, 2),
                "cumulative_pct": round(min(cumulative, 100.0), 2),
            }
        )

    # 2) Repurchase timing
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
    repurchase_timing = [
        {"name": "0-30d", "count": int(repurchase_row[0] or 0)},
        {"name": "31-60d", "count": int(repurchase_row[1] or 0)},
        {"name": "61-90d", "count": int(repurchase_row[2] or 0)},
        {"name": "90d+", "count": int(repurchase_row[3] or 0)},
    ]

    # 3) Loyalty vs churn balance
    loyalty_row = session.exec(
        text(
            """
            WITH filtered_clients AS (
                SELECT c.client_id, c.client_segment
                FROM "client" AS c
                WHERE (:country = 'ALL' OR c.client_country = :country)
                  AND (:segment = 'ALL' OR c.client_segment = :segment)
            ),
            tx_by_client AS (
                SELECT
                    t.client_id AS client_id,
                    MAX(t.sale_date) AS last_tx
                FROM "transaction" AS t
                GROUP BY t.client_id
            ),
            window_tx AS (
                SELECT
                    t.client_id AS client_id,
                    COUNT(*) AS tx_window
                FROM "transaction" AS t
                WHERE t.sale_date >= :current_start
                  AND t.sale_date <= :latest_date
                GROUP BY t.client_id
            )
            SELECT
                SUM(CASE WHEN COALESCE(w.tx_window, 0) >= 2 THEN 1 ELSE 0 END) AS loyal,
                SUM(CASE WHEN COALESCE(w.tx_window, 0) = 1 THEN 1 ELSE 0 END) AS active,
                SUM(
                    CASE
                        WHEN COALESCE(w.tx_window, 0) = 0
                          AND tx.last_tx >= :churn_cutoff
                          AND fc.client_segment <> 'INACTIVE_1Y'
                        THEN 1
                        ELSE 0
                    END
                ) AS at_risk,
                SUM(
                    CASE
                        WHEN tx.last_tx < :churn_cutoff
                          OR tx.last_tx IS NULL
                          OR fc.client_segment = 'INACTIVE_1Y'
                        THEN 1
                        ELSE 0
                    END
                ) AS churned
            FROM filtered_clients AS fc
            LEFT JOIN tx_by_client AS tx ON tx.client_id = fc.client_id
            LEFT JOIN window_tx AS w ON w.client_id = fc.client_id
            """
        ),
        params=params,
    ).first()
    loyalty_churn_balance = [
        {"name": "Loyal", "count": int(loyalty_row[0] or 0)},
        {"name": "Active", "count": int(loyalty_row[1] or 0)},
        {"name": "At Risk", "count": int(loyalty_row[2] or 0)},
        {"name": "Churned", "count": int(loyalty_row[3] or 0)},
    ]

    # 4) Category preference
    category_rows = session.exec(
        text(
            scoped_tx_cte
            + """
            , category_revenue AS (
                SELECT
                    p.category AS category,
                    COALESCE(SUM(tx.sales_net_amount_eur), 0) AS revenue,
                    COUNT(*) AS tx_count
                FROM scoped_tx AS tx
                JOIN "product" AS p ON p.product_id = tx.product_id
                GROUP BY p.category
            ),
            category_total AS (
                SELECT COALESCE(SUM(revenue), 0) AS total_revenue
                FROM category_revenue
            )
            SELECT
                category,
                revenue,
                tx_count,
                CASE
                    WHEN total_revenue > 0 THEN (revenue * 100.0 / total_revenue)
                    ELSE 0
                END AS share_pct
            FROM category_revenue
            CROSS JOIN category_total
            ORDER BY revenue DESC
            LIMIT 8
            """
        ),
        params=params,
    ).all()
    category_preference = [
        {
            "name": str(row[0]),
            "revenue": round(float(row[1] or 0.0), 2),
            "transactions": int(row[2] or 0),
            "share_pct": round(float(row[3] or 0.0), 2),
        }
        for row in category_rows
        if row and row[0] is not None
    ]

    # 5) Next-purchase transitions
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
    next_purchase_transition = {"categories": categories, "matrix": matrix}

    # 6) Stock impact on conversion (conversion proxy)
    stock_impact_rows = session.exec(
        text(
            scoped_tx_cte
            + """
            , demand_by_product AS (
                SELECT
                    product_id,
                    COUNT(*) AS tx_count,
                    COUNT(DISTINCT client_id) AS buyer_count
                FROM scoped_tx
                GROUP BY product_id
            ),
            stock_scope AS (
                SELECT
                    s.product_id AS product_id,
                    COALESCE(
                        SUM(
                            CASE
                                WHEN :country = 'ALL' OR s.store_country = :country THEN s.quantity
                                ELSE 0
                            END
                        ),
                        0
                    ) AS qty
                FROM "stocksnapshot" AS s
                GROUP BY s.product_id
            )
            SELECT
                CASE
                    WHEN COALESCE(ss.qty, 0) > 0 THEN 'In Stock'
                    ELSE 'Out of Stock'
                END AS stock_state,
                COUNT(*) AS sku_count,
                COALESCE(SUM(d.tx_count), 0) AS tx_count,
                COALESCE(AVG(CAST(d.buyer_count AS REAL)), 0) AS buyers_per_sku
            FROM demand_by_product AS d
            LEFT JOIN stock_scope AS ss ON ss.product_id = d.product_id
            GROUP BY stock_state
            """
        ),
        params=params,
    ).all()
    stock_state_map: dict[str, dict[str, float | int | str]] = {
        "In Stock": {"name": "In Stock", "sku_count": 0, "tx_count": 0, "buyers_per_sku": 0.0},
        "Out of Stock": {"name": "Out of Stock", "sku_count": 0, "tx_count": 0, "buyers_per_sku": 0.0},
    }
    total_stock_tx = 0
    for row in stock_impact_rows:
        state = str(row[0])
        sku_count = int(row[1] or 0)
        tx_count = int(row[2] or 0)
        buyers_per_sku = float(row[3] or 0.0)
        total_stock_tx += tx_count
        if state not in stock_state_map:
            stock_state_map[state] = {"name": state, "sku_count": 0, "tx_count": 0, "buyers_per_sku": 0.0}
        stock_state_map[state]["sku_count"] = sku_count
        stock_state_map[state]["tx_count"] = tx_count
        stock_state_map[state]["buyers_per_sku"] = round(buyers_per_sku, 2)

    stock_impact_conversion: list[dict[str, float | int | str]] = []
    for state in ["In Stock", "Out of Stock"]:
        entry = dict(stock_state_map[state])
        tx_count = int(entry["tx_count"]) if isinstance(entry["tx_count"], int) else 0
        tx_share_pct = (tx_count / total_stock_tx * 100.0) if total_stock_tx > 0 else 0.0
        entry["tx_share_pct"] = round(tx_share_pct, 2)
        stock_impact_conversion.append(entry)

    # 7) Value at risk and opportunity
    value_row = session.exec(
        text(
            """
            WITH filtered_clients AS (
                SELECT c.client_id
                FROM "client" AS c
                WHERE (:country = 'ALL' OR c.client_country = :country)
                  AND (:segment = 'ALL' OR c.client_segment = :segment)
            ),
            revenue_windows AS (
                SELECT
                    t.client_id AS client_id,
                    COALESCE(
                        SUM(
                            CASE
                                WHEN t.sale_date >= :current_start AND t.sale_date <= :latest_date
                                THEN t.sales_net_amount_eur
                                ELSE 0
                            END
                        ),
                        0
                    ) AS rev_current,
                    COALESCE(
                        SUM(
                            CASE
                                WHEN t.sale_date >= :previous_start AND t.sale_date <= :previous_end
                                THEN t.sales_net_amount_eur
                                ELSE 0
                            END
                        ),
                        0
                    ) AS rev_previous
                FROM "transaction" AS t
                GROUP BY t.client_id
            )
            SELECT
                COALESCE(
                    SUM(
                        CASE
                            WHEN COALESCE(r.rev_current, 0) > 0 OR COALESCE(r.rev_previous, 0) > 0
                            THEN MIN(COALESCE(r.rev_current, 0), COALESCE(r.rev_previous, 0))
                            ELSE 0
                        END
                    ),
                    0
                ) AS retained_value,
                COALESCE(
                    SUM(
                        CASE
                            WHEN COALESCE(r.rev_previous, 0) > COALESCE(r.rev_current, 0)
                            THEN COALESCE(r.rev_previous, 0) - COALESCE(r.rev_current, 0)
                            ELSE 0
                        END
                    ),
                    0
                ) AS value_at_risk,
                COALESCE(
                    SUM(
                        CASE
                            WHEN COALESCE(r.rev_current, 0) > COALESCE(r.rev_previous, 0)
                            THEN COALESCE(r.rev_current, 0) - COALESCE(r.rev_previous, 0)
                            ELSE 0
                        END
                    ),
                    0
                ) AS upside_opportunity
            FROM filtered_clients AS fc
            LEFT JOIN revenue_windows AS r ON r.client_id = fc.client_id
            """
        ),
        params=params,
    ).first()
    value_risk_opportunity = [
        {"name": "Retained Value", "value": round(float(value_row[0] or 0.0), 2)},
        {"name": "Value at Risk", "value": round(float(value_row[1] or 0.0), 2)},
        {"name": "Upside Opportunity", "value": round(float(value_row[2] or 0.0), 2)},
    ]

    # Action-oriented insight
    top_category = category_preference[0]["name"] if category_preference else "N/A"
    top_transition = None
    if next_purchase_transition["matrix"]:
        non_self_cells = [
            cell
            for cell in next_purchase_transition["matrix"]
            if cell["from"] != cell["to"] and float(cell["prob"]) > 0
        ]
        if non_self_cells:
            top_transition = max(non_self_cells, key=lambda cell: float(cell["prob"]))

    at_risk_value = value_risk_opportunity[1]["value"]
    if top_transition:
        action_insight = (
            f"Protect EUR {float(at_risk_value):,.0f} at-risk value while prioritizing "
            f"cross-sell from {top_transition['from']} to {top_transition['to']}."
        )
    else:
        action_insight = (
            f"Protect EUR {float(at_risk_value):,.0f} at-risk value and focus on retention in top category {top_category}."
        )

    return {
        "latest_date": latest_date.isoformat(),
        "days": days,
        "country": country,
        "segment": segment,
        "country_options": country_options,
        "segment_options": segment_options,
        "revenue_concentration": revenue_concentration,
        "repurchase_timing": repurchase_timing,
        "loyalty_churn_balance": loyalty_churn_balance,
        "category_preference": category_preference,
        "next_purchase_transition": next_purchase_transition,
        "stock_impact_conversion": stock_impact_conversion,
        "value_risk_opportunity": value_risk_opportunity,
        "action_insight": action_insight,
    }
