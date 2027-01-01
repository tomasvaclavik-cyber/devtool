"""Testy exportu dat pro web."""

import json
from datetime import date, datetime, timedelta
from pathlib import Path

import pytest
from click.testing import CliRunner

from ote import export
from ote.cli import main
from ote.db import get_connection, is_saved, save_prices
from ote.spot import PRAGUE_TZ, SpotPrice, expected_intervals, interval_times

RATE = 24.5


def prices_for(day: date, eur: float = 100.0) -> list[SpotPrice]:
    return [SpotPrice(*interval_times(day, i), eur + i, (eur + i) * RATE)
            for i in range(expected_intervals(day))]


@pytest.fixture
def out(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    monkeypatch.setenv("OTE_DB_PATH", str(tmp_path / "prices.db"))
    conn = get_connection()
    today = datetime.now(PRAGUE_TZ).date()
    for back in range(-1, 45):
        day = today - timedelta(days=back)
        save_prices(conn, day, prices_for(day), RATE)
    conn.close()
    return tmp_path / "web"


def read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def no_network(monkeypatch: pytest.MonkeyPatch) -> None:
    def down(*_: object) -> None:
        raise RuntimeError("Open-Meteo 429")
    monkeypatch.setitem(export.STEPS, "predikce", down)
    monkeypatch.setitem(export.STEPS, "přesnost modelu", down)


def test_prices_and_stats(out: Path) -> None:
    conn = get_connection()
    export.export_prices(conn, out)
    export.export_stats(conn, out)
    recent = read(out / "recent.json")["days"]
    tomorrow = datetime.now(PRAGUE_TZ).date() + timedelta(days=1)
    assert recent[-1]["d"] == tomorrow.isoformat()
    assert len(recent) == export.RECENT_DAYS + 2  # + dnešek a zítřek
    assert recent[-1]["r"] == RATE
    assert recent[-1]["e"][:3] == [100.0, 101.0, 102.0]
    history = [d["d"] for f in sorted((out / "history").glob("*.json")) for d in read(f)["days"]]
    assert len(history) == 46
    assert history == sorted(history)
    stats = read(out / "stats.json")
    assert len(stats["daily"]) == 46
    assert len(stats["patterns"]) == len(stats["peakProbability"]) == 24
    assert len(stats["profiles"]) == 6


def test_unchanged_file_is_not_rewritten(tmp_path: Path) -> None:
    path = tmp_path / "a.json"
    assert export.write_json(path, {"generated": "1", "x": (1, 2)})
    assert not export.write_json(path, {"generated": "2", "x": (1, 2)})
    assert read(path)["generated"] == "1"
    assert export.write_json(path, {"generated": "3", "x": (1, 3)})


def test_outage_keeps_fresh_forecast(out: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    no_network(monkeypatch)
    for name in ("forecast.json", "evaluation.json"):
        export.write_json(out / name, {"generated": export._stamp(), "days": []})
    result = CliRunner().invoke(main, ["export", "--out", str(out)])
    assert result.exit_code == 0, result.output
    assert "429" in result.output
    assert (out / "recent.json").exists()


def test_outage_with_old_or_missing_forecast_fails(
    out: Path, monkeypatch: pytest.MonkeyPatch,
) -> None:
    no_network(monkeypatch)
    old = (datetime.now(PRAGUE_TZ) - timedelta(hours=30)).isoformat()
    export.write_json(out / "forecast.json", {"generated": old})
    result = CliRunner().invoke(main, ["export", "--out", str(out)])
    assert result.exit_code == 1
    assert "predikce, přesnost modelu" in result.output
    assert (out / "recent.json").exists()  # ceny se připravily i tak


def test_is_saved(tmp_path: Path) -> None:
    conn = get_connection(tmp_path / "p.db")
    for day in (date(2026, 1, 5), date(2025, 10, 26)):  # běžný den a přechod na zimní čas
        save_prices(conn, day, prices_for(day), RATE)
        assert is_saved(conn, day, prices_for(day), RATE)
        assert not is_saved(conn, day, prices_for(day), 24.6)
        assert not is_saved(conn, day, prices_for(day, 90.0), RATE)
    assert not is_saved(conn, date(2026, 1, 6), prices_for(date(2026, 1, 6)), RATE)
