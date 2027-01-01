"""Testy pro `ote update` – opakování při výpadku a doplnění chybějících dnů."""

from datetime import date, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from click.testing import CliRunner

from ote import cli
from ote.db import get_connection, get_missing_dates, save_prices
from ote.spot import PRAGUE_TZ, SpotPrice, expected_intervals, interval_times

TODAY = datetime.now(PRAGUE_TZ).date()


def make_prices(day: date) -> list[SpotPrice]:
    return [SpotPrice(*interval_times(day, i), 100.0, 2450.0)
            for i in range(expected_intervals(day))]


class FakeOte:
    """Náhrada OTE: `down` = dny, které vždy vyprší; `fail_first` = počet úvodních výpadků."""

    def __init__(self) -> None:
        self.calls: list[tuple[date, date | None]] = []
        self.down: set[date] = set()
        self.fail_first = 0

    def __call__(
        self, day: date, rate_day: date | None = None,
    ) -> tuple[list[SpotPrice], float]:
        self.calls.append((day, rate_day))
        if day in self.down or len(self.calls) <= self.fail_first:
            raise httpx.ConnectTimeout("timed out")
        return ([] if day > TODAY else make_prices(day)), 24.5


@pytest.fixture
def ote(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> FakeOte:
    fake = FakeOte()
    monkeypatch.setenv("OTE_DB_PATH", str(tmp_path / "prices.db"))
    monkeypatch.setattr(cli, "fetch_spot_prices", fake)
    monkeypatch.setattr(cli.time, "sleep", lambda _: None)
    return fake


def missing(days: int) -> list[date]:
    conn = get_connection()
    try:
        return get_missing_dates(conn, TODAY - timedelta(days=days), TODAY)
    finally:
        conn.close()


def test_update_fills_only_missing_days(ote: FakeOte) -> None:
    conn = get_connection()
    for back in (1, 3):
        day = TODAY - timedelta(days=back)
        save_prices(conn, day, make_prices(day), 24.0)
    conn.close()

    result = CliRunner().invoke(cli.main, ["update", "--days", "3"])

    assert result.exit_code == 0, result.output
    gap = TODAY - timedelta(days=2)
    # Chybějící den kurzem platným v ten den, dnešek a zítřek posledním
    assert ote.calls == [(TODAY, None), (gap, gap), (TODAY + timedelta(days=1), None)]
    assert missing(3) == []


def test_update_retries_after_timeout(ote: FakeOte) -> None:
    ote.fail_first = 2
    result = CliRunner().invoke(cli.main, ["update", "--days", "0"])
    assert result.exit_code == 0, result.output
    assert [day for day, _ in ote.calls[:3]] == [TODAY] * 3
    assert missing(0) == []


def test_update_fails_but_keeps_the_rest(ote: FakeOte) -> None:
    down = TODAY - timedelta(days=1)
    ote.down = {down}
    result = CliRunner().invoke(cli.main, ["update", "--days", "2"])
    assert result.exit_code == 1
    assert down.isoformat() in result.output
    assert missing(2) == [down]


def test_update_outage_does_not_retry_every_day(ote: FakeOte) -> None:
    ote.down = {TODAY + timedelta(days=i) for i in range(-14, 2)}
    result = CliRunner().invoke(cli.main, ["update"])
    assert result.exit_code == 1
    # První den se všemi pokusy, zbylých 15 dní po jednom
    assert len(ote.calls) == len(cli.UPDATE_RETRY_DELAYS) + 1 + 15


def test_save_exits_nonzero_on_error(ote: FakeOte) -> None:
    ote.down = {TODAY}
    result = CliRunner().invoke(cli.main, ["save", "-d", TODAY.isoformat()])
    assert result.exit_code == 1


def test_expected_intervals_dst() -> None:
    assert expected_intervals(date(2026, 3, 29)) == 92
    assert expected_intervals(date(2026, 10, 25)) == 100
    assert expected_intervals(date(2026, 12, 12)) == 96
