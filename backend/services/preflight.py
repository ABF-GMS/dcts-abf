"""
Preflight checks shared by the save and validate ("preview") paths.

Every transaction-placing service method runs its business rules through a
`Preflight`. The same rules then serve two callers:

  • Save path  (collect=False): the first blocking issue raises the usual
    HTTPException, so existing error codes and HTTP statuses are unchanged.
  • Validate path (collect=True): every blocking issue and warning is
    collected and returned together, and nothing is written.

Keeping one set of rules for both paths means a preview can never approve
something the real save would reject for a rule-based reason (stock can
still change between preview and confirm — the save path re-checks under
its row lock).
"""
from collections.abc import Awaitable
from typing import Any, TypeVar

from fastapi import HTTPException, status

from schemas.inventory import PreflightIssue

T = TypeVar("T")


def api_error(
    code: str,
    message: str,
    *,
    field: str | None = None,
    params: dict[str, Any] | None = None,
    http: int = status.HTTP_400_BAD_REQUEST,
) -> HTTPException:
    """Build the standard error envelope detail, carrying optional params the
    frontend uses to render a translated, specific message."""
    detail: dict[str, Any] = {"code": code, "message": message}
    if field:
        detail["field"] = field
    if params:
        detail["params"] = params
    return HTTPException(status_code=http, detail=detail)


class Preflight:
    def __init__(self, *, collect: bool) -> None:
        self.collect = collect
        self.errors: list[PreflightIssue] = []
        self.warnings: list[PreflightIssue] = []

    @property
    def ok(self) -> bool:
        return not self.errors

    def block(
        self,
        code: str,
        message: str,
        *,
        field: str | None = None,
        params: dict[str, Any] | None = None,
        http: int = status.HTTP_400_BAD_REQUEST,
    ) -> None:
        """Record a blocking issue; on the save path, raise it immediately."""
        if not self.collect:
            raise api_error(code, message, field=field, params=params, http=http)
        self.errors.append(PreflightIssue(
            code=code, message=message, field=field, params=_clean(params),
        ))

    def warn(
        self,
        code: str,
        message: str,
        *,
        field: str | None = None,
        params: dict[str, Any] | None = None,
    ) -> None:
        """Warnings never block and are only reported on the validate path."""
        if self.collect:
            self.warnings.append(PreflightIssue(
                code=code, message=message, field=field, params=_clean(params),
            ))

    async def capture(self, awaitable: Awaitable[T]) -> T | None:
        """Run an existing guard that raises HTTPException and record its
        failure as a blocking issue. Returns None when the guard failed."""
        try:
            return await awaitable
        except HTTPException as exc:
            detail = exc.detail if isinstance(exc.detail, dict) else {}
            if not self.collect:
                raise
            self.errors.append(PreflightIssue(
                code=str(detail.get("code", "HTTP_ERROR")),
                message=str(detail.get("message", exc.detail)),
                field=detail.get("field"),
                params=_clean(detail.get("params")),
            ))
            return None


def _clean(params: dict[str, Any] | None) -> dict[str, str | int | float]:
    """Keep params JSON- and ICU-message-safe."""
    out: dict[str, str | int | float] = {}
    for key, value in (params or {}).items():
        if value is None:
            continue
        out[key] = value if isinstance(value, (int, float)) and not isinstance(value, bool) else str(value)
    return out
