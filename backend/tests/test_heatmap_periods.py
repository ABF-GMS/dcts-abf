"""
The windows behind the heat map's period selector.

Every preset is compared against the window of the same length immediately
before it, so a percentage change means something. The cases that are easy to
get wrong, and are therefore the ones pinned here, are the month presets: a
month-to-date window must be compared against the same number of elapsed days
last month, never against a whole month, or every early-month reading would
show a collapse.
"""
from datetime import date

import pytest
from fastapi import HTTPException

from routers.admin_analysis import _period_bounds, _validate_custom

pytestmark = pytest.mark.asyncio

# A Tuesday mid-month, in a 30-day month, preceded by a 31-day month.
AS_OF = date(2026, 11, 17)


def bounds(period, **custom):
    return _period_bounds(period, AS_OF, custom.get("custom"))


# ── Day presets ──────────────────────────────────────────────────────────────

async def test_today_compares_against_yesterday():
    assert bounds("today") == (
        date(2026, 11, 17), date(2026, 11, 17),
        date(2026, 11, 16), date(2026, 11, 16),
    )


async def test_yesterday_compares_against_the_day_before():
    assert bounds("yesterday") == (
        date(2026, 11, 16), date(2026, 11, 16),
        date(2026, 11, 15), date(2026, 11, 15),
    )


# ── Rolling windows ──────────────────────────────────────────────────────────

async def test_last_7_is_inclusive_of_today():
    """Seven days means today plus the six before it, not eight."""
    cur_start, cur_end, _, _ = bounds("last_7")
    assert (cur_start, cur_end) == (date(2026, 11, 11), date(2026, 11, 17))
    assert (cur_end - cur_start).days + 1 == 7


async def test_last_7_comparison_is_the_seven_days_before_that():
    _, _, prev_start, prev_end = bounds("last_7")
    assert (prev_start, prev_end) == (date(2026, 11, 4), date(2026, 11, 10))


async def test_last_30_windows_are_equal_length_and_do_not_overlap():
    cur_start, cur_end, prev_start, prev_end = bounds("last_30")
    assert (cur_end - cur_start).days == (prev_end - prev_start).days
    assert prev_end < cur_start


# ── Month presets ────────────────────────────────────────────────────────────

async def test_this_month_runs_from_the_first_to_today():
    cur_start, cur_end, _, _ = bounds("this_month")
    assert (cur_start, cur_end) == (date(2026, 11, 1), date(2026, 11, 17))


async def test_this_month_compares_against_the_same_elapsed_days_last_month():
    """Not against the whole of last month, which would read as a fall every
    time the month is young."""
    _, _, prev_start, prev_end = bounds("this_month")
    assert (prev_start, prev_end) == (date(2026, 10, 1), date(2026, 10, 17))


async def test_this_month_comparison_is_clamped_to_a_shorter_previous_month():
    """31 March compared against February, which has no 31st."""
    _, _, prev_start, prev_end = _period_bounds("this_month", date(2026, 3, 31))
    assert prev_start == date(2026, 2, 1)
    assert prev_end == date(2026, 2, 28)


async def test_last_month_is_the_whole_previous_month():
    cur_start, cur_end, _, _ = bounds("last_month")
    assert (cur_start, cur_end) == (date(2026, 10, 1), date(2026, 10, 31))


async def test_last_month_compares_against_the_month_before_it():
    _, _, prev_start, prev_end = bounds("last_month")
    assert (prev_start, prev_end) == (date(2026, 9, 1), date(2026, 9, 30))


async def test_last_month_on_the_first_of_january_crosses_the_year():
    cur_start, cur_end, prev_start, prev_end = _period_bounds(
        "last_month", date(2027, 1, 1),
    )
    assert (cur_start, cur_end) == (date(2026, 12, 1), date(2026, 12, 31))
    assert (prev_start, prev_end) == (date(2026, 11, 1), date(2026, 11, 30))


# ── Custom ───────────────────────────────────────────────────────────────────

async def test_custom_dates_are_used_exactly_as_given():
    chosen = (date(2026, 6, 1), date(2026, 6, 30),
              date(2025, 6, 1), date(2025, 6, 30))
    assert _period_bounds("custom", AS_OF, chosen) == chosen


async def test_custom_windows_may_differ_in_length():
    """A fortnight against a quarter is a question an operator is allowed to
    ask; the two windows are not forced to match."""
    chosen = (date(2026, 11, 1), date(2026, 11, 14),
              date(2026, 1, 1), date(2026, 3, 31))
    assert _validate_custom("custom", *chosen) == chosen


async def test_custom_windows_may_overlap():
    """Comparing a month against the year containing it is legitimate."""
    chosen = (date(2026, 11, 1), date(2026, 11, 30),
              date(2026, 1, 1), date(2026, 12, 31))
    assert _validate_custom("custom", *chosen) == chosen


async def test_custom_needs_all_four_dates():
    with pytest.raises(HTTPException) as exc:
        _validate_custom("custom", date(2026, 11, 1), date(2026, 11, 30), None, None)
    assert exc.value.status_code == 400
    assert "compare_from" in exc.value.detail


async def test_an_inverted_current_window_is_refused():
    with pytest.raises(HTTPException) as exc:
        _validate_custom("custom", date(2026, 11, 30), date(2026, 11, 1),
                         date(2026, 10, 1), date(2026, 10, 31))
    assert "current_from must not be after current_to" in exc.value.detail


async def test_an_inverted_comparison_window_is_refused():
    with pytest.raises(HTTPException) as exc:
        _validate_custom("custom", date(2026, 11, 1), date(2026, 11, 30),
                         date(2026, 10, 31), date(2026, 10, 1))
    assert "compare_from must not be after compare_to" in exc.value.detail


async def test_custom_dates_are_refused_on_a_preset():
    """Silently ignoring them would leave the operator looking at a window
    they did not ask for."""
    with pytest.raises(HTTPException) as exc:
        _validate_custom("last_30", date(2026, 11, 1), date(2026, 11, 30),
                         date(2026, 10, 1), date(2026, 10, 31))
    assert "only when period=custom" in exc.value.detail


async def test_a_preset_needs_no_custom_dates():
    assert _validate_custom("last_30", None, None, None, None) is None
