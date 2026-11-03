"""
DCTS – Drug of Concern Tracking System
FastAPI application entry point.
"""
import logging
import uuid
from contextlib import asynccontextmanager
from datetime import UTC, datetime

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from core.cognito import get_verifier
from core.config import get_settings
from middleware.audit import audit_trail_middleware
from routers import admin, admin_analysis, admin_stakeholder, admin_stocks, audit, auth, cf_wholesaler_links, firms, geography, inspector, inventory, notifications, products, reports

settings = get_settings()

logging.basicConfig(
    level=logging.DEBUG if settings.debug else logging.INFO,
    format="%(asctime)s  %(levelname)-8s  %(name)s  %(message)s",
)
logger = logging.getLogger(__name__)


# ── Lifespan ──────────────────────────────────────────────────────────────────

@asynccontextmanager
async def lifespan(app: FastAPI):
    """Warm up expensive singletons on startup."""
    logger.info("DCTS backend starting (env=%s)", settings.app_env)

    if settings.cognito_user_pool_id and not settings.cognito_user_pool_id.startswith("ap-south-1_XXX"):
        # Pre-fetch Cognito JWKS so the first request doesn't pay the RTT
        try:
            verifier = get_verifier()
            await verifier._load_jwks()
            logger.info("Cognito JWKS loaded")
        except Exception as exc:
            # Non-fatal: JWKS will be fetched lazily on first auth request
            logger.warning("Could not pre-fetch Cognito JWKS: %s", exc)
    else:
        logger.warning(
            "COGNITO_USER_POOL_ID not configured — JWT verification will fail. "
            "Run `terraform apply` then update .env with real values."
        )

    yield

    logger.info("DCTS backend shutting down")


# ── App ───────────────────────────────────────────────────────────────────────

app = FastAPI(
    title="DCTS API",
    description=(
        "Drug of Concern Tracking System — "
        "Punjab State Drugs Controller"
    ),
    version="1.0.0",
    docs_url="/docs" if settings.debug else None,
    redoc_url="/redoc" if settings.debug else None,
    lifespan=lifespan,
)

app.middleware("http")(audit_trail_middleware)

# ── CORS ──────────────────────────────────────────────────────────────────────
# Tighten allowed_origins to your frontend domain in production
app.add_middleware(
    CORSMiddleware,
    allow_origins=(
        ["*"]
        if settings.debug
        else [
            "http://localhost:3101",
            "http://46.225.136.102:9000",
        ]
    ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ── Exception handlers ────────────────────────────────────────────────────────

def _meta(request: Request) -> dict:
    """Reuse the middleware's request id so a reference shown to the user
    matches the audit trail and server logs."""
    return {
        "request_id": getattr(request.state, "request_id", None) or str(uuid.uuid4()),
        "timestamp": datetime.now(UTC).isoformat(),
    }


def _validation_items(exc: RequestValidationError) -> list[dict]:
    """One readable entry per failed field: {field, type, message, params}."""
    items = []
    for err in exc.errors():
        loc = [str(part) for part in err.get("loc", ()) if part not in ("body", "query", "path")]
        message = str(err.get("msg", "Invalid value"))
        if message.startswith("Value error, "):
            message = message[len("Value error, "):]
        ctx = {
            key: value for key, value in (err.get("ctx") or {}).items()
            if isinstance(value, (int, float, str)) and not isinstance(value, bool)
        }
        items.append({
            "field": ".".join(loc) or None,
            "type": err.get("type"),
            "message": message,
            "params": ctx,
        })
    return items


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
):
    """
    Transform Pydantic validation errors into the standard error envelope.
    `message`/`field` describe the first problem (kept for older callers);
    `errors` lists every failed field so forms can show them all.
    """
    items = _validation_items(exc)
    first = items[0] if items else {"field": None, "message": "Check the entered information and try again."}
    message = (
        f"{first['field']}: {first['message']}" if first["field"] else first["message"]
    )

    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={
            "success": False,
            "error": {
                "code": "VALIDATION_ERROR",
                "message": message,
                "field": first["field"],
                "errors": items,
            },
            "meta": _meta(request),
        },
    )


@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    """Wrap HTTPException detail into the standard error envelope."""
    detail = exc.detail
    if isinstance(detail, dict):
        error = detail
    else:
        error = {"code": "HTTP_ERROR", "message": str(detail)}

    return JSONResponse(
        status_code=exc.status_code,
        content={
            "success": False,
            "error": error,
            "meta": _meta(request),
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    """Catch-all — never leak stack traces to the client."""
    meta = _meta(request)
    logger.exception(
        "Unhandled exception on %s %s (request_id=%s)",
        request.method, request.url, meta["request_id"],
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "success": False,
            "error": {
                "code": "INTERNAL_ERROR",
                "message": (
                    "The server couldn't complete this request, so nothing was saved. "
                    f"Please try again. If it keeps happening, contact support with reference {meta['request_id']}."
                ),
                "params": {"reference": meta["request_id"]},
            },
            "meta": meta,
        },
    )


# ── Routers ───────────────────────────────────────────────────────────────────

PREFIX = settings.api_v1_prefix   # "/v1"

app.include_router(auth.router,         prefix=PREFIX)
app.include_router(firms.router,        prefix=PREFIX)
app.include_router(inspector.router,    prefix=PREFIX)
app.include_router(inventory.router,    prefix=PREFIX)
app.include_router(geography.public_router, prefix=PREFIX)
app.include_router(geography.admin_router,  prefix=PREFIX)
app.include_router(admin.router,        prefix=PREFIX)
app.include_router(audit.router,        prefix=PREFIX)
app.include_router(admin_stocks.router, prefix=PREFIX)
app.include_router(admin_analysis.router, prefix=PREFIX)
app.include_router(admin_stakeholder.router, prefix=PREFIX)
app.include_router(notifications.router, prefix=PREFIX)
app.include_router(cf_wholesaler_links.router, prefix=PREFIX)
app.include_router(products.router, prefix=PREFIX)
app.include_router(reports.router, prefix=PREFIX)


# ── Health check ──────────────────────────────────────────────────────────────

@app.get("/health", tags=["Health"], include_in_schema=False)
async def health():
    return {"status": "ok", "env": settings.app_env}


# ── Dev entry point ───────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=8000,
        reload=True,
    )
