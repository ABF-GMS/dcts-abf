"""
DCTS – Drug of Concern Tracking System
FastAPI application entry point.
"""
import logging
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from core.cognito import get_verifier
from core.config import get_settings
from middleware.audit import audit_trail_middleware
from routers import admin, admin_stocks, audit, auth, cf_wholesaler_links, firms, geography, inspector, inventory, notifications, products, reports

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

@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    request: Request, exc: RequestValidationError
):
    """
    Transform Pydantic validation errors into the standard error envelope.
    Returns the first error field + message so the frontend can highlight it.
    """
    errors = exc.errors()
    first = errors[0] if errors else {}
    field = ".".join(str(loc) for loc in first.get("loc", [])[1:]) or None
    message = first.get("msg", "Validation error")

    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={
            "success": False,
            "error": {
                "code": "VALIDATION_ERROR",
                "message": message,
                "field": field,
            },
            "meta": {
                "request_id": str(uuid.uuid4()),
                "timestamp": __import__("datetime").datetime.utcnow().isoformat(),
            },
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
            "meta": {
                "request_id": str(uuid.uuid4()),
                "timestamp": __import__("datetime").datetime.utcnow().isoformat(),
            },
        },
    )


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    """Catch-all — never leak stack traces to the client."""
    logger.exception("Unhandled exception on %s %s", request.method, request.url)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "success": False,
            "error": {
                "code": "INTERNAL_ERROR",
                "message": "An unexpected error occurred. Please try again.",
            },
            "meta": {
                "request_id": str(uuid.uuid4()),
                "timestamp": __import__("datetime").datetime.utcnow().isoformat(),
            },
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
