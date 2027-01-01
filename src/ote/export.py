"""Export dat pro web na Vercelu: ceny, statistiky a predikce jako malé JSON soubory.

Web nic nepočítá ani nečte z databáze – stáhne si hotové soubory. Výpočty zůstávají stejné
jako v Streamlit dashboardu (`analysis.py`, `price_model.py`, `weather.py`).

Soubory:
  recent.json          ceny posledních 32 dní + zítřek (stačí pro první vykreslení)
  history/RRRR-MM.json ceny po měsících (načítá se, až když si uživatel vybere starší den)
  stats.json           denní a měsíční statistiky, analýza, profily, volatilita, špičky
  forecast.json        predikce po 15 minutách
  evaluation.json      přesnost modelu a korelace s počasím (přepočet jen s novým dnem cen)
"""

from __future__ import annotations

import json
import os
import sqlite3
import time
from collections.abc import Callable
from dataclasses import asdict
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from ote.spot import PRAGUE_TZ

RECENT_DAYS = 32
FORECAST_AHEAD = 7  # dnes + 7: po půlnoci má web pořád celých 7 dní, i když export ještě neběžel


def use_prague_time() -> None:
    """`date.today()` v analýze musí být pražský den, i když Action běží v UTC."""
    os.environ["TZ"] = "Europe/Prague"
    time.tzset()


def write_json(path: Path, data: dict[str, Any]) -> bool:
    """Zapíše JSON, jen když se změnil obsah (kromě času vytvoření) – méně commitů."""
    if path.exists():
        try:
            old = json.loads(path.read_text(encoding="utf-8"))
        except ValueError:
            old = {}
        new = json.loads(json.dumps(data))
        if {**old, "generated": None} == {**new, "generated": None}:
            return False
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False),
                   encoding="utf-8")
    tmp.replace(path)
    return True


def _stamp() -> str:
    return datetime.now(PRAGUE_TZ).isoformat(timespec="seconds")


def load_days(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    """Všechny dny: d = datum, r = kurz EUR/CZK, e = ceny v EUR/MWh po čtvrthodinách."""
    days: dict[str, dict[str, Any]] = {}
    for row in conn.execute(
        "SELECT report_date, price_eur, eur_czk_rate FROM spot_prices "
        "ORDER BY report_date, time_from"
    ):
        day = days.setdefault(row["report_date"], {
            "d": row["report_date"], "r": row["eur_czk_rate"], "e": []})
        day["e"].append(row["price_eur"])
    return list(days.values())


def export_prices(conn: sqlite3.Connection, out: Path) -> None:
    days = load_days(conn)
    since = (date.today() - timedelta(days=RECENT_DAYS)).isoformat()
    write_json(out / "recent.json",
               {"generated": _stamp(), "days": [d for d in days if d["d"] >= since]})
    months: dict[str, list[dict[str, Any]]] = {}
    for day in days:
        months.setdefault(day["d"][:7], []).append(day)
    for month, month_days in months.items():
        write_json(out / "history" / f"{month}.json", {"days": month_days})


def export_stats(conn: sqlite3.Connection, out: Path) -> None:
    from ote import analysis
    from ote.db import get_available_years, get_monthly_stats

    daily = [
        [r["report_date"], round(r["lo"], 1), round(r["hi"], 1), round(r["av"], 1)]
        for r in conn.execute(
            "SELECT report_date, MIN(price_czk) lo, MAX(price_czk) hi, AVG(price_czk) av "
            "FROM spot_prices GROUP BY report_date ORDER BY report_date")
    ]
    negative = {days: asdict(analysis.get_negative_price_stats(conn, days_back=days))
                for days in (7, 30)}
    write_json(out / "stats.json", {
        "generated": _stamp(),
        "asOf": date.today().isoformat(),
        "daily": daily,
        "monthly": {str(y): [asdict(m) for m in get_monthly_stats(conn, y)]
                    for y in get_available_years(conn)},
        "patterns": [asdict(p) for p in analysis.get_hourly_patterns(conn, days_back=30)],
        "best": analysis.get_best_hours(conn, top_n=5),
        "worst": analysis.get_worst_hours(conn, top_n=5),
        "heatmap": [[h["weekday_name"], h["hour"], round(h["avg_price"], 1)]
                    for h in analysis.get_weekday_hour_heatmap_data(conn, days_back=60)],
        "negative": {
            "count7": negative[7]["count"], "count30": negative[30]["count"],
            "min30": negative[30]["min_price"],
            "hours": [negative[30]["hours_distribution"].get(h, 0) for h in range(24)],
            "risky": analysis.get_negative_price_forecast(conn),
            "list": [[h.date.isoformat(), h.hour, round(h.price_czk, 1)]
                     for h in analysis.get_negative_price_hours_list(conn, days_back=30)],
        },
        "distribution": asdict(analysis.get_price_distribution(conn, days_back=30)),
        "trend": asdict(analysis.get_price_trend(conn, days_back=30)),
        "ma": [[m.date.isoformat(), round(m.daily_avg, 1),
                None if m.ma7 is None else round(m.ma7, 1),
                None if m.ma30 is None else round(m.ma30, 1)]
               for m in analysis.get_moving_averages(conn, days_back=60)],
        "profiles": [asdict(p) for p in analysis.get_all_profiles_comparison(conn)],
        "volatility": asdict(analysis.get_volatility_metrics(conn)),
        "peaks": asdict(analysis.get_peak_analysis(conn)),
        "peakProbability": [round(analysis.get_peak_probability_by_hour(conn).get(h, 0), 4)
                            for h in range(24)],
        "peaksTomorrow": [asdict(p) for p in analysis.predict_peaks_tomorrow(conn)
                          if p.probability >= 0.2],
    })


def price_frame(conn: sqlite3.Connection, days_back: int) -> Any:
    """Ceny z DB (`ote update` už do ní dnešek i zítřek uložil)."""
    import pandas as pd

    from ote.db import get_prices_for_range

    today = date.today()
    rows = get_prices_for_range(conn, today - timedelta(days=days_back),
                                today + timedelta(days=1))
    return pd.DataFrame({"time_from": [p.time_from for p in rows],
                         "price_czk": [p.price_czk for p in rows]})


def last_complete_day(prices: Any) -> date:
    counts = prices.groupby(prices["time_from"].dt.date).size()
    return max(d for d, n in counts.items() if n >= 90)


def export_forecast(conn: sqlite3.Connection, out: Path) -> None:
    from ote.price_model import TRAIN_DAYS, fetch_gas_prices, fetch_weather, forecast

    prices = price_frame(conn, TRAIN_DAYS + 5)
    last_known = last_complete_day(prices)
    predicted = forecast(prices, fetch_weather(), last_known,
                         date.today() + timedelta(days=FORECAST_AHEAD), gas=fetch_gas_prices())
    days = [
        {"d": day.isoformat(), "h": int(part["h"].iloc[0]),
         "p": [round(float(v), 1) for v in part["predicted"]]}
        for day, part in predicted.groupby(predicted["time_from"].dt.date) if len(part) == 96
    ]
    write_json(out / "forecast.json", {
        "generated": _stamp(), "lastKnown": last_known.isoformat(), "days": days})


def export_evaluation(conn: sqlite3.Connection, out: Path) -> None:
    """Backtest a korelace – desítky stažení a tréninků, proto jen jednou pro každý nový den."""
    from ote.price_model import TRAIN_DAYS, evaluate, fetch_gas_prices, fetch_weather_lagged
    from ote.weather import get_weather_price_correlation

    path = out / "evaluation.json"
    prices = price_frame(conn, TRAIN_DAYS + 30)
    key = last_complete_day(prices).isoformat()
    if path.exists() and json.loads(path.read_text(encoding="utf-8")).get("key") == key:
        return
    result = evaluate(prices, fetch_weather_lagged(past_days=60), origins=14,
                      gas=fetch_gas_prices())
    correlation = get_weather_price_correlation(conn, days_back=30)
    write_json(path, {
        "generated": _stamp(), "key": key,
        "model": None if result is None else {
            "origins": result.origins, "mae": result.mae, "baselineMae": result.baseline_mae,
            "bias": result.bias, "dailyMae": result.daily_mae,
            "horizon": [[int(r.h), r.model_mae, r.baseline_mae]
                        for r in result.by_horizon.itertuples()],
            "quantiles": [[int(r.h), r.q10, r.q90]
                          for r in result.residual_quantiles.itertuples()],
            "lastRun": {
                "start": result.last_run["time_from"].min().date().isoformat(),
                "actual": [round(float(v), 1) for v in result.last_run["actual"]],
                "predicted": [round(float(v), 1) for v in result.last_run["predicted"]],
            },
        },
        "correlation": None if correlation is None else asdict(correlation),
    })


STEPS: dict[str, Callable[[sqlite3.Connection, Path], None]] = {
    "ceny": export_prices,
    "statistiky": export_stats,
    "predikce": export_forecast,
    "přesnost modelu": export_evaluation,
}


# Kolik hodin smí být soubor starý, než se výpadek kroku ohlásí jako chyba
MAX_AGE_HOURS = {"predikce": ("forecast.json", 24), "přesnost modelu": ("evaluation.json", 48)}


def is_fresh(out: Path, step: str) -> bool:
    """Má web pro neúspěšný krok použitelný předchozí soubor?"""
    if step not in MAX_AGE_HOURS:
        return False
    name, hours = MAX_AGE_HOURS[step]
    try:
        made = datetime.fromisoformat(
            json.loads((out / name).read_text(encoding="utf-8"))["generated"])
    except (OSError, ValueError, KeyError):
        return False
    return datetime.now(PRAGUE_TZ) - made < timedelta(hours=hours)


def export_all(conn: sqlite3.Connection, out: Path) -> dict[str, str]:
    """Spustí všechny kroky; výpadek jednoho nezastaví ostatní (zůstane předchozí soubor).

    Vrací {krok: chyba} jen pro neúspěšné kroky.
    """
    use_prague_time()
    errors = {}
    for name, step in STEPS.items():
        try:
            step(conn, out)
        except Exception as e:  # noqa: BLE001 – cizí API, chyba se hlásí na konci
            errors[name] = f"{type(e).__name__}: {e}"
    return errors
