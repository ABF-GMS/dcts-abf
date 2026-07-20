"""
Authentication endpoints.

POST /v1/auth/token          Sign in with email + password → JWT tokens
POST /v1/auth/refresh        Exchange refresh token → new access + id tokens
POST /v1/auth/confirm-email  Confirm email with Cognito verification code
POST /v1/auth/forgot-password        Trigger password reset email
POST /v1/auth/reset-password         Complete password reset
POST /v1/auth/change-password        Authenticated password change
"""
import logging

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.database import get_db
from core.deps import get_current_node
from models.node_registry import NodeRegistry
from schemas.auth import (
    ChangePasswordRequest,
    ConfirmEmailRequest,
    ForgotPasswordRequest,
    RefreshRequest,
    RefreshResponse,
    ResetPasswordRequest,
    SignInRequest,
    SignInResponse,
)
from schemas.common import ApiResponse
from services.cognito_service import get_cognito_service

router = APIRouter(prefix="/auth", tags=["Authentication"])
logger = logging.getLogger(__name__)

_bearer = HTTPBearer(auto_error=False)


@router.post(
    "/token",
    response_model=ApiResponse[SignInResponse],
    summary="Sign in",
    description="Authenticate with email and password. Returns Cognito JWT tokens.",
)
async def sign_in(
    body: SignInRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    request.state.audit_actor_email = str(body.email)
    cognito = get_cognito_service()
    try:
        result = cognito.initiate_auth(
            email=body.email,
            password=body.password,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "AUTH_FAILED", "message": str(exc)},
        ) from exc
    except RuntimeError as exc:
        logger.exception("Sign-in runtime error")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "AUTH_SERVICE_ERROR", "message": str(exc)},
        ) from exc

    node = (await db.execute(
        select(NodeRegistry).where(NodeRegistry.contact_email.ilike(str(body.email)))
    )).scalar_one_or_none()
    if node is not None:
        request.state.node = node

    return ApiResponse.ok(
        SignInResponse(
            access_token=result["AccessToken"],
            id_token=result["IdToken"],
            refresh_token=result["RefreshToken"],
            expires_in=result["ExpiresIn"],
        )
    )


@router.post(
    "/logout",
    response_model=ApiResponse[dict],
    summary="Record sign out",
)
async def sign_out(
    request: Request,
    node: NodeRegistry = Depends(get_current_node),
):
    return ApiResponse.ok({"message": "Signed out"})


@router.post(
    "/refresh",
    response_model=ApiResponse[RefreshResponse],
    summary="Refresh tokens",
    description="Exchange a refresh token for new access and ID tokens.",
)
async def refresh(body: RefreshRequest):
    cognito = get_cognito_service()
    try:
        result = cognito.refresh_token(body.refresh_token)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "INVALID_REFRESH_TOKEN", "message": str(exc)},
        ) from exc
    except RuntimeError as exc:
        logger.exception("Token refresh runtime error")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "AUTH_SERVICE_ERROR", "message": str(exc)},
        ) from exc

    return ApiResponse.ok(
        RefreshResponse(
            access_token=result["AccessToken"],
            id_token=result["IdToken"],
            expires_in=result["ExpiresIn"],
        )
    )


@router.post(
    "/confirm-email",
    response_model=ApiResponse[dict],
    summary="Confirm email address",
    description="Submit the 6-digit verification code sent to the registered email.",
)
async def confirm_email(body: ConfirmEmailRequest):
    cognito = get_cognito_service()
    try:
        cognito.confirm_sign_up(email=body.email, code=body.confirmation_code)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "CONFIRM_FAILED", "message": str(exc)},
        ) from exc

    return ApiResponse.ok({"message": "Email confirmed successfully. You can now sign in."})


@router.post(
    "/forgot-password",
    response_model=ApiResponse[dict],
    summary="Request password reset",
    description="Send a password reset code to the registered email.",
)
async def forgot_password(body: ForgotPasswordRequest):
    cognito = get_cognito_service()
    # Always return success — don't reveal whether the email is registered
    cognito.forgot_password(email=body.email)
    return ApiResponse.ok(
        {"message": "If an account exists with this email, a reset code has been sent."}
    )


@router.post(
    "/reset-password",
    response_model=ApiResponse[dict],
    summary="Complete password reset",
    description="Set a new password using the reset code sent to email.",
)
async def reset_password(body: ResetPasswordRequest):
    cognito = get_cognito_service()
    try:
        cognito.confirm_forgot_password(
            email=body.email,
            code=body.confirmation_code,
            new_password=body.new_password,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "RESET_FAILED", "message": str(exc)},
        ) from exc

    return ApiResponse.ok({"message": "Password reset successfully. You can now sign in."})


@router.post(
    "/change-password",
    response_model=ApiResponse[dict],
    summary="Change password",
    description="Change password for the currently signed-in user. Requires a valid access token.",
)
async def change_password(
    body: ChangePasswordRequest,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
):
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "MISSING_TOKEN", "message": "Authorization header required"},
        )
    if body.current_password == body.new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "SAME_PASSWORD",
                "message": "New password must be different from current password",
            },
        )

    cognito = get_cognito_service()
    try:
        cognito.change_password(
            access_token=credentials.credentials,
            previous_password=body.current_password,
            proposed_password=body.new_password,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "CHANGE_PASSWORD_FAILED", "message": str(exc)},
        ) from exc
    except RuntimeError as exc:
        logger.exception("Change password runtime error")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"code": "AUTH_SERVICE_ERROR", "message": str(exc)},
        ) from exc

    return ApiResponse.ok({"message": "Password changed successfully."})
