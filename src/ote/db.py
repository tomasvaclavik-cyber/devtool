"""Databázový modul pro ukládání spotových cen."""

import os
import sqlite3
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from pathlib import Path

from ote.spot import SpotPrice, expected_intervals


def get_default_db_path() -> Path:
    """Vrátí výchozí cestu k databázi.

    Pořadí:
    1. OTE_DB_PATH env proměnná
    2. data/prices.db v pracovním adresáři (pro Streamlit Cloud)
    3. ~/.ote/prices.db (lokální vývoj)
    """
    env_path = os.environ.get("OTE_DB_PATH")
    if env_path:
        return Path(env_path)

    # Pro Streamlit Cloud - hledej data/prices.db v pracovním adresáři
    cwd_db = Path.cwd() / "data" / "prices.db"
    if cwd_db.exists():
        return cwd_db

    return Path.home() / ".ote" / "prices.db"


def get_connection(db_path: Path | None = None) -> sqlite3.Connection:
    """Vytvoří připojení k databázi."""
    if db_path is None:
        db_path = get_default_db_path()

    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    return conn


def init_db(conn: sqlite3.Connection) -> None:
    """Inicializuje databázové schéma."""
    conn.execute("""
        CREATE TABLE IF NOT EXISTS spot_prices (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            report_date DATE NOT NULL,
            time_from DATETIME NOT NULL,
            time_to DATETIME NOT NULL,
            price_eur REAL NOT NULL,
            price_czk REAL NOT NULL,
            eur_czk_rate REAL NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(report_date, time_from)
        )
    """)
    conn.execute("""
        CREATE INDEX IF NOT EXISTS idx_report_date ON spot_prices(report_date)
    """)
    conn.commit()


def save_prices(
    conn: sqlite3.Connection,
    report_date: date,
    prices: list[SpotPrice],
    eur_czk_rate: float,
) -> int:
    """Uloží ceny do databáze.

    Returns:
        Počet uložených záznamů.
    """
    init_db(conn)

    # Den se ukládá celý znovu – po opravě časů u změny času nesmí zůstat staré řádky
    conn.execute("DELETE FROM spot_prices WHERE report_date = ?", (report_date.isoformat(),))
    # Opakovaná hodina při přechodu na zimní čas (fold=1) by kolidovala s UNIQUE
    # (report_date, time_from) – v historii zůstává její první (letní) výskyt
    prices = [p for p in prices if not p.time_from.fold]

    cursor = conn.executemany(
        """
        INSERT OR REPLACE INTO spot_prices
        (report_date, time_from, time_to, price_eur, price_czk, eur_czk_rate)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        [
            (
                report_date.isoformat(),
                p.time_from.isoformat(),
                p.time_to.isoformat(),
                p.price_eur,
                p.price_czk,
                eur_czk_rate,
            )
            for p in prices
        ],
    )
    conn.commit()
    return cursor.rowcount


def is_saved(
    conn: sqlite3.Connection, report_date: date, prices: list[SpotPrice], eur_czk_rate: float,
) -> bool:
    """True, když už jsou v databázi tytéž ceny se stejným kurzem (není co přepisovat)."""
    saved = [
        tuple(row) for row in conn.execute(
            "SELECT time_from, price_eur, eur_czk_rate FROM spot_prices "
            "WHERE report_date = ? ORDER BY time_from", (report_date.isoformat(),))
    ]
    return saved == sorted(
        (p.time_from.isoformat(), p.price_eur, eur_czk_rate) for p in prices if not p.time_from.fold
    )


def get_prices_for_date(
    conn: sqlite3.Connection,
    report_date: date,
) -> list[SpotPrice]:
    """Načte ceny z databáze pro daný den."""
    init_db(conn)

    cursor = conn.execute(
        """
        SELECT time_from, time_to, price_eur, price_czk
        FROM spot_prices
        WHERE report_date = ?
        ORDER BY time_from
        """,
        (report_date.isoformat(),),
    )

    return [
        SpotPrice(
            time_from=datetime.fromisoformat(row["time_from"]),
            time_to=datetime.fromisoformat(row["time_to"]),
            price_eur=row["price_eur"],
            price_czk=row["price_czk"],
        )
        for row in cursor.fetchall()
    ]


def get_price_at(conn: sqlite3.Connection, time_from: datetime) -> float | None:
    """Vrátí spotovou cenu (CZK/MWh) intervalu začínajícího v daný čas, pokud je v DB."""
    init_db(conn)
    row = conn.execute(
        "SELECT price_czk FROM spot_prices WHERE time_from = ?",
        (time_from.replace(fold=0).isoformat(),),
    ).fetchone()
    return row["price_czk"] if row else None


def get_available_dates(conn: sqlite3.Connection) -> list[date]:
    """Vrátí seznam dostupných dat v databázi."""
    init_db(conn)

    cursor = conn.execute("""
        SELECT DISTINCT report_date FROM spot_prices ORDER BY report_date DESC
    """)

    return [date.fromisoformat(row["report_date"]) for row in cursor.fetchall()]


def get_missing_dates(conn: sqlite3.Connection, start: date, end: date) -> list[date]:
    """Dny od `start` do `end` včetně, které v databázi chybí nebo nejsou celé."""
    counts = dict(conn.execute(
        "SELECT report_date, COUNT(*) FROM spot_prices WHERE report_date BETWEEN ? AND ? "
        "GROUP BY report_date",
        (start.isoformat(), end.isoformat()),
    ).fetchall())
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    # Z opakované hodiny při přechodu na zimní čas se ukládá jen první výskyt → nejvýš 96
    return [d for d in days if counts.get(d.isoformat(), 0) < min(expected_intervals(d), 96)]


def get_daily_stats(conn: sqlite3.Connection, report_date: date) -> dict[str, float] | None:
    """Vrátí statistiky pro daný den."""
    init_db(conn)

    cursor = conn.execute(
        """
        SELECT
            MIN(price_czk) as min_price,
            MAX(price_czk) as max_price,
            AVG(price_czk) as avg_price,
            COUNT(*) as count,
            MAX(eur_czk_rate) as eur_czk_rate
        FROM spot_prices
        WHERE report_date = ?
        """,
        (report_date.isoformat(),),
    )

    row = cursor.fetchone()
    if row and row["count"] > 0:
        return {
            "min": row["min_price"],
            "max": row["max_price"],
            "avg": row["avg_price"],
            "count": row["count"],
            "eur_czk_rate": row["eur_czk_rate"],
        }
    return None


def get_prices_for_range(
    conn: sqlite3.Connection,
    start_date: date,
    end_date: date,
) -> list[SpotPrice]:
    """Načte ceny z databáze pro rozsah dat."""
    init_db(conn)

    cursor = conn.execute(
        """
        SELECT time_from, time_to, price_eur, price_czk
        FROM spot_prices
        WHERE report_date >= ? AND report_date <= ?
        ORDER BY time_from
        """,
        (start_date.isoformat(), end_date.isoformat()),
    )

    return [
        SpotPrice(
            time_from=datetime.fromisoformat(row["time_from"]),
            time_to=datetime.fromisoformat(row["time_to"]),
            price_eur=row["price_eur"],
            price_czk=row["price_czk"],
        )
        for row in cursor.fetchall()
    ]


def get_hourly_aggregates(
    conn: sqlite3.Connection,
    days_back: int = 30,
) -> list[dict[str, float]]:
    """Vrátí průměrné ceny agregované podle hodiny.

    Returns:
        Seznam slovníků s klíči: hour, avg_price, min_price, max_price, count
    """
    init_db(conn)

    cursor = conn.execute(
        """
        SELECT
            CAST(strftime('%H', time_from) AS INTEGER) as hour,
            AVG(price_czk) as avg_price,
            MIN(price_czk) as min_price,
            MAX(price_czk) as max_price,
            COUNT(*) as count
        FROM spot_prices
        WHERE report_date >= date('now', ?)
        GROUP BY hour
        ORDER BY hour
        """,
        (f"-{days_back} days",),
    )

    return [
        {
            "hour": row["hour"],
            "avg_price": row["avg_price"],
            "min_price": row["min_price"],
            "max_price": row["max_price"],
            "count": row["count"],
        }
        for row in cursor.fetchall()
    ]


def get_weekday_aggregates(
    conn: sqlite3.Connection,
    days_back: int = 60,
) -> list[dict[str, float]]:
    """Vrátí průměrné ceny agregované podle dne v týdnu a hodiny.

    Returns:
        Seznam slovníků s klíči: weekday (0=Monday), hour, avg_price, count
    """
    init_db(conn)

    cursor = conn.execute(
        """
        SELECT
            CAST(strftime('%w', time_from) AS INTEGER) as weekday_sun,
            CAST(strftime('%H', time_from) AS INTEGER) as hour,
            AVG(price_czk) as avg_price,
            COUNT(*) as count
        FROM spot_prices
        WHERE report_date >= date('now', ?)
        GROUP BY weekday_sun, hour
        ORDER BY weekday_sun, hour
        """,
        (f"-{days_back} days",),
    )

    # Převod z neděle=0 na pondělí=0
    return [
        {
            "weekday": (row["weekday_sun"] - 1) % 7,  # 0=Monday, 6=Sunday
            "hour": row["hour"],
            "avg_price": row["avg_price"],
            "count": row["count"],
        }
        for row in cursor.fetchall()
    ]


def get_data_days_count(conn: sqlite3.Connection) -> int:
    """Vrátí počet dnů s daty v databázi."""
    init_db(conn)

    cursor = conn.execute("""
        SELECT COUNT(DISTINCT report_date) as count FROM spot_prices
    """)

    row = cursor.fetchone()
    return row["count"] if row else 0


def get_overall_stats(conn: sqlite3.Connection, days_back: int = 30) -> dict[str, float] | None:
    """Vrátí celkové statistiky za období."""
    init_db(conn)

    cursor = conn.execute(
        """
        SELECT
            AVG(price_czk) as avg_price,
            MIN(price_czk) as min_price,
            MAX(price_czk) as max_price,
            COUNT(*) as count
        FROM spot_prices
        WHERE report_date >= date('now', ?)
        """,
        (f"-{days_back} days",),
    )

    row = cursor.fetchone()
    if row and row["count"] > 0:
        return {
            "avg": row["avg_price"],
            "min": row["min_price"],
            "max": row["max_price"],
            "count": row["count"],
        }
    return None


@dataclass
class NegativePriceHour:
    """Hodina s negativní cenou."""

    date: date
    hour: int
    price_czk: float


@dataclass
class DailyAverage:
    """Denní průměry cen."""

    date: date
    avg_price: float
    min_price: float
    max_price: float


def get_negative_price_hours(
    conn: sqlite3.Connection,
    days_back: int = 30,
) -> list[NegativePriceHour]:
    """Vrátí hodiny s negativní nebo nulovou cenou.

    Returns:
        Seznam NegativePriceHour.
    """
    init_db(conn)

    cursor = conn.execute(
        """
        SELECT
            report_date,
            CAST(strftime('%H', time_from) AS INTEGER) as hour,
            MIN(price_czk) as price_czk
        FROM spot_prices
        WHERE report_date >= date('now', ?)
          AND price_czk <= 0
        GROUP BY report_date, hour
        ORDER BY report_date DESC, hour
        """,
        (f"-{days_back} days",),
    )

    return [
        NegativePriceHour(
            date=date.fromisoformat(row["report_date"]),
            hour=row["hour"],
            price_czk=row["price_czk"],
        )
        for row in cursor.fetchall()
    ]


def get_daily_averages(
    conn: sqlite3.Connection,
    days_back: int = 60,
) -> list[DailyAverage]:
    """Vrátí denní průměry cen.

    Returns:
        Seznam DailyAverage.
    """
    init_db(conn)

    cursor = conn.execute(
        """
        SELECT
            report_date,
            AVG(price_czk) as avg_price,
            MIN(price_czk) as min_price,
            MAX(price_czk) as max_price
        FROM spot_prices
        WHERE report_date >= date('now', ?)
        GROUP BY report_date
        ORDER BY report_date
        """,
        (f"-{days_back} days",),
    )

    return [
        DailyAverage(
            date=date.fromisoformat(row["report_date"]),
            avg_price=row["avg_price"],
            min_price=row["min_price"],
            max_price=row["max_price"],
        )
        for row in cursor.fetchall()
    ]


@dataclass
class MonthlyStats:
    """Měsíční statistiky cen."""

    month: int
    days: int
    intervals: int
    avg_price: float
    min_price: float
    max_price: float
    negative_count: int


def get_available_years(conn: sqlite3.Connection) -> list[int]:
    """Vrátí roky, pro které jsou v databázi data (od nejnovějšího)."""
    init_db(conn)

    cursor = conn.execute("""
        SELECT DISTINCT CAST(strftime('%Y', report_date) AS INTEGER) as year
        FROM spot_prices
        ORDER BY year DESC
    """)

    return [row["year"] for row in cursor.fetchall()]


def get_monthly_stats(conn: sqlite3.Connection, year: int) -> list[MonthlyStats]:
    """Vrátí průměrné, minimální a maximální ceny po měsících daného roku.

    Průměr je přes všechny 15min intervaly měsíce (časově vážený).
    """
    init_db(conn)

    cursor = conn.execute(
        """
        SELECT
            CAST(strftime('%m', report_date) AS INTEGER) as month,
            COUNT(DISTINCT report_date) as days,
            COUNT(*) as intervals,
            AVG(price_czk) as avg_price,
            MIN(price_czk) as min_price,
            MAX(price_czk) as max_price,
            SUM(CASE WHEN price_czk < 0 THEN 1 ELSE 0 END) as negative_count
        FROM spot_prices
        WHERE strftime('%Y', report_date) = ?
        GROUP BY month
        ORDER BY month
        """,
        (str(year),),
    )

    return [
        MonthlyStats(
            month=row["month"],
            days=row["days"],
            intervals=row["intervals"],
            avg_price=row["avg_price"],
            min_price=row["min_price"],
            max_price=row["max_price"],
            negative_count=row["negative_count"],
        )
        for row in cursor.fetchall()
    ]
