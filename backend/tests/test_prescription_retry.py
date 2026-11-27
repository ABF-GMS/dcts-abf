"""
Retrying a prescription reading that failed transiently.

Measured on the project's sample prescriptions, two or three calls in fourteen
came back as an HTTP error - all of them HTTP 429, the per-minute quota. The
same files succeeded when asked again a few seconds later. Without a retry
each one costs the pharmacist a hand-typed date and looks identical to a
prescription that genuinely has none.

Throttling is therefore the common case, and it is the one the backoff has to
be long enough for: the first version waited half a second and a second and a
half, which both fell inside the same quota window.

The counter is the constraint: a sale preview is blocked while this runs, so
only failures that return quickly are repeated. A timeout has already spent
the whole budget and is never retried.
"""
import asyncio
import time
from email.utils import formatdate

import httpx
import pytest

from models.enums import PrescriptionAnalysisStatusEnum as Status
from services import prescription_analysis as analysis

pytestmark = pytest.mark.asyncio

PNG = "image/png"
DATA = b"not a real image, the transport is stubbed"

GOOD_BODY = {
    "candidates": [{
        "content": {"parts": [{"text": '{"is_prescription": true, '
                                       '"prescription_date": "2026-10-24"}'}]}
    }]
}


class _FakeResponse:
    def __init__(
        self,
        status_code: int,
        payload: dict | None = None,
        headers: dict | None = None,
    ) -> None:
        self.status_code = status_code
        self._payload = payload or {}
        self.headers = headers if headers is not None else {}

    def json(self) -> dict:
        return self._payload

    def raise_for_status(self) -> None:
        if self.status_code >= 400:
            raise httpx.HTTPStatusError(
                f"HTTP {self.status_code}", request=None, response=self,
            )


def _analyser(monkeypatch, outcomes: list):
    """An analyser whose transport returns `outcomes` in order.

    Each outcome is a _FakeResponse to return or an exception to raise.
    """
    calls = {"n": 0, "waits": []}
    a = analysis.PrescriptionAnalyser()
    monkeypatch.setattr(a, "_project", "test-project", raising=False)
    monkeypatch.setattr(a, "_token", lambda: "test-token", raising=False)
    # No real waiting, but record what was asked for. The genuine sleep has to
    # be captured before patching, or the replacement calls itself.
    real_sleep = asyncio.sleep

    async def no_wait(seconds):
        calls["waits"].append(seconds)
        await real_sleep(0)

    monkeypatch.setattr(analysis.asyncio, "sleep", no_wait)

    async def fake_post(self, url, **kwargs):
        outcome = outcomes[min(calls["n"], len(outcomes) - 1)]
        calls["n"] += 1
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)
    return a, calls


# ── What gets another go ─────────────────────────────────────────────────────

async def test_a_throttled_call_is_retried_and_succeeds(monkeypatch):
    """The case measured on the samples: one 429, then fine."""
    a, calls = _analyser(monkeypatch, [
        _FakeResponse(429), _FakeResponse(200, GOOD_BODY),
    ])

    result = await a.analyse(DATA, PNG)

    assert result.status is Status.OK
    assert calls["n"] == 2


@pytest.mark.parametrize("code", [408, 429, 500, 502, 503, 504])
async def test_every_transient_status_is_retried(monkeypatch, code):
    a, calls = _analyser(monkeypatch, [
        _FakeResponse(code), _FakeResponse(200, GOOD_BODY),
    ])

    assert (await a.analyse(DATA, PNG)).status is Status.OK
    assert calls["n"] == 2


async def test_a_dropped_connection_is_retried(monkeypatch):
    a, calls = _analyser(monkeypatch, [
        httpx.ConnectError("connection refused"),
        _FakeResponse(200, GOOD_BODY),
    ])

    assert (await a.analyse(DATA, PNG)).status is Status.OK
    assert calls["n"] == 2


async def test_it_gives_up_after_the_last_attempt(monkeypatch):
    a, calls = _analyser(monkeypatch, [_FakeResponse(503)])

    result = await a.analyse(DATA, PNG)

    assert result.status is Status.FAILED
    assert calls["n"] == analysis.MAX_ATTEMPTS


# ── What does not ────────────────────────────────────────────────────────────

@pytest.mark.parametrize("code", [400, 401, 403, 404, 413])
async def test_a_permanent_failure_is_not_retried(monkeypatch, code):
    """A malformed request or a bad credential fails identically however many
    times it is asked; repeating it only delays the pharmacist."""
    a, calls = _analyser(monkeypatch, [_FakeResponse(code)])

    result = await a.analyse(DATA, PNG)

    assert result.status is Status.FAILED
    assert calls["n"] == 1


async def test_a_timeout_is_not_retried(monkeypatch):
    """It has already spent the whole budget. Trying again would double the
    wait before the form asks for the date by hand."""
    a, calls = _analyser(monkeypatch, [httpx.ReadTimeout("too slow")])

    result = await a.analyse(DATA, PNG)

    assert result.status is Status.TIMED_OUT
    assert calls["n"] == 1


# ── What the log is allowed to say ───────────────────────────────────────────

async def test_the_status_code_is_logged(monkeypatch, caplog):
    """An operator cannot act on "HTTPStatusError". The code is the one thing
    that separates a quota problem from a broken request, and it carries no
    patient data."""
    a, _ = _analyser(monkeypatch, [_FakeResponse(429)])

    with caplog.at_level("WARNING"):
        await a.analyse(DATA, PNG)

    assert "HTTP 429" in caplog.text


async def test_the_response_body_is_never_logged(monkeypatch, caplog):
    secret = "Ravinder Kaur, 42F, Alprazolam 0.5mg"
    a, _ = _analyser(monkeypatch, [
        _FakeResponse(400, {"error": {"message": secret}}),
    ])

    with caplog.at_level("WARNING"):
        await a.analyse(DATA, PNG)

    assert secret not in caplog.text
    assert "Ravinder" not in caplog.text
    assert "HTTP 400" in caplog.text


async def test_the_attempt_count_is_logged(monkeypatch, caplog):
    """So a run of retries in the logs is recognisable as one sale, not three."""
    a, _ = _analyser(monkeypatch, [_FakeResponse(503)])

    with caplog.at_level("WARNING"):
        await a.analyse(DATA, PNG)

    assert f"1/{analysis.MAX_ATTEMPTS}" in caplog.text
    assert "giving up" in caplog.text


# ── How long it waits ────────────────────────────────────────────────────────

async def test_throttling_waits_longer_than_a_busy_server(monkeypatch):
    """Why this exists: 0.5s and 1.5s both landed inside the same quota
    window, so against a real 429 all three attempts failed together and the
    retry spent itself for nothing."""
    a, calls = _analyser(monkeypatch, [_FakeResponse(429)])

    await a.analyse(DATA, PNG)

    assert calls["waits"] == list(analysis.THROTTLE_BACKOFF_SECONDS)
    assert sum(calls["waits"]) >= 6.0  # the gap the samples needed


async def test_a_busy_server_keeps_the_short_wait(monkeypatch):
    """A 503 is not a quota. Making the pharmacist wait seven seconds for one
    would be paying the throttle price without the throttle."""
    a, calls = _analyser(monkeypatch, [_FakeResponse(503)])

    await a.analyse(DATA, PNG)

    assert calls["waits"] == list(analysis.BACKOFF_SECONDS)


async def test_nothing_is_waited_before_giving_up(monkeypatch):
    """A permanent failure returns at once: no backoff on the way out."""
    a, calls = _analyser(monkeypatch, [_FakeResponse(400)])

    await a.analyse(DATA, PNG)

    assert calls["waits"] == []


async def test_it_stops_waiting_once_the_call_succeeds(monkeypatch):
    a, calls = _analyser(monkeypatch, [
        _FakeResponse(429), _FakeResponse(200, GOOD_BODY),
    ])

    await a.analyse(DATA, PNG)

    assert calls["waits"] == [analysis.THROTTLE_BACKOFF_SECONDS[0]]


# ── Retry-After ──────────────────────────────────────────────────────────────

async def test_the_server_is_obeyed_when_it_asks_for_longer():
    response = _FakeResponse(429, headers={"Retry-After": "6"})

    assert analysis._backoff_for(1, 429, response) == 6.0


async def test_a_shorter_request_does_not_shorten_the_wait():
    """Vertex asking for one second does not make a one-second wait enough -
    the measured quota window is longer than that."""
    response = _FakeResponse(429, headers={"Retry-After": "1"})

    assert (analysis._backoff_for(1, 429, response)
            == analysis.THROTTLE_BACKOFF_SECONDS[0])


async def test_an_absurd_request_is_capped():
    """Someone is at the counter. A five-minute Retry-After is not waited."""
    response = _FakeResponse(429, headers={"Retry-After": "300"})

    assert analysis._backoff_for(1, 429, response) == analysis.MAX_BACKOFF_SECONDS


async def test_an_http_date_is_understood():
    soon = formatdate(time.time() + 4, usegmt=True)
    response = _FakeResponse(429, headers={"Retry-After": soon})

    wait = analysis._backoff_for(1, 429, response)

    assert 2.0 <= wait <= analysis.MAX_BACKOFF_SECONDS


@pytest.mark.parametrize("raw", ["", "soon", "-1", None])
async def test_an_unusable_header_falls_back_to_the_table(raw):
    headers = {} if raw is None else {"Retry-After": raw}
    response = _FakeResponse(429, headers=headers)

    assert (analysis._backoff_for(1, 429, response)
            == analysis.THROTTLE_BACKOFF_SECONDS[0])


async def test_a_missing_response_falls_back_to_the_table():
    """A dropped connection has no response to read a header from."""
    assert analysis._backoff_for(1, None, None) == analysis.BACKOFF_SECONDS[0]


# ── The budget ───────────────────────────────────────────────────────────────

async def test_there_is_a_wait_for_every_retry():
    for table in (analysis.BACKOFF_SECONDS, analysis.THROTTLE_BACKOFF_SECONDS):
        assert len(table) == analysis.MAX_ATTEMPTS - 1


async def test_the_waiting_stays_short_enough_for_a_counter():
    """Someone is standing at the till. Even the throttle path, and even when
    the server asks for longer, has to stay within a wait a person will sit
    through beside the per-attempt timeout."""
    assert sum(analysis.BACKOFF_SECONDS) <= 3.0
    assert sum(analysis.THROTTLE_BACKOFF_SECONDS) <= 10.0
    assert analysis.MAX_BACKOFF_SECONDS <= 10.0
