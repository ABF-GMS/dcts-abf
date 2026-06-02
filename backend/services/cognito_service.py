"""
Thin wrapper around the AWS Cognito Identity Provider API.

All Cognito calls go through this module so the rest of the codebase
never imports boto3 directly. This also makes it easy to mock in tests.
"""
import logging
from functools import lru_cache

import boto3
from botocore.exceptions import ClientError

from core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()


class CognitoService:
    def __init__(self) -> None:
        self._client = boto3.client(
            "cognito-idp",
            region_name=settings.aws_region,
        )
        self._pool_id = settings.cognito_user_pool_id
        self._client_id = settings.cognito_client_id

    # ── User creation ─────────────────────────────────────────────────────────

    def admin_create_user(
        self,
        email: str,
        node_id: str,
        node_type: str,
        temp_password: str,
    ) -> str:
        """
        Create a user in the Cognito User Pool.

        Returns the Cognito `sub` (UUID) for the created user.
        The sub is stored in NodeRegistry.cognito_sub for JWT→node lookup.

        The user is created with a temporary password. They must change it
        on first sign-in (FORCE_CHANGE_PASSWORD flow). Email is auto-verified
        because we control the registration process.
        """
        try:
            response = self._client.admin_create_user(
                UserPoolId=self._pool_id,
                Username=email,
                TemporaryPassword=temp_password,
                MessageAction="SUPPRESS",   # We send our own welcome email
                UserAttributes=[
                    {"Name": "email", "Value": email},
                    {"Name": "email_verified", "Value": "true"},
                    {"Name": "custom:node_id", "Value": node_id},
                    {"Name": "custom:node_type", "Value": node_type},
                ],
            )
        except ClientError as exc:
            error_code = exc.response["Error"]["Code"]
            if error_code == "UsernameExistsException":
                raise ValueError(
                    "An account with this email already exists"
                ) from exc
            logger.exception("Cognito admin_create_user failed")
            raise RuntimeError("Failed to create authentication account") from exc

        # Extract sub from attributes list
        user_attrs = response["User"]["Attributes"]
        sub = next(a["Value"] for a in user_attrs if a["Name"] == "sub")
        return sub

    def admin_set_permanent_password(self, email: str, password: str) -> None:
        """
        Set a permanent password so the user doesn't face FORCE_CHANGE_PASSWORD.
        Called right after admin_create_user during registration.
        """
        try:
            self._client.admin_set_user_password(
                UserPoolId=self._pool_id,
                Username=email,
                Password=password,
                Permanent=True,
            )
        except ClientError as exc:
            logger.exception("admin_set_user_password failed")
            raise RuntimeError("Failed to set user password") from exc

    # ── Sign-in ───────────────────────────────────────────────────────────────

    def initiate_auth(self, email: str, password: str) -> dict:
        """
        Authenticate a user with email + password.

        Returns Cognito AuthenticationResult dict containing:
          AccessToken, IdToken, RefreshToken, ExpiresIn
        """
        try:
            response = self._client.initiate_auth(
                AuthFlow="USER_PASSWORD_AUTH",
                AuthParameters={
                    "USERNAME": email,
                    "PASSWORD": password,
                },
                ClientId=self._client_id,
            )
        except ClientError as exc:
            error_code = exc.response["Error"]["Code"]
            if error_code in (
                "NotAuthorizedException",
                "UserNotFoundException",
            ):
                # Deliberate vague message — don't reveal which is wrong
                raise ValueError(
                    "Incorrect email or password"
                ) from exc
            if error_code == "UserNotConfirmedException":
                raise ValueError(
                    "Email not confirmed. Please verify your email first."
                ) from exc
            logger.exception("Cognito initiate_auth failed")
            raise RuntimeError("Authentication service error") from exc

        challenge = response.get("ChallengeName")
        if challenge == "NEW_PASSWORD_REQUIRED":
            raise ValueError(
                "Password change required. "
                "Please use the change-password endpoint."
            )

        return response["AuthenticationResult"]

    # ── Token refresh ─────────────────────────────────────────────────────────

    def refresh_token(self, refresh_token: str) -> dict:
        """
        Use a refresh token to obtain a new access + id token pair.
        Returns the AuthenticationResult dict (no RefreshToken in response).
        """
        try:
            response = self._client.initiate_auth(
                AuthFlow="REFRESH_TOKEN_AUTH",
                AuthParameters={"REFRESH_TOKEN": refresh_token},
                ClientId=self._client_id,
            )
        except ClientError as exc:
            error_code = exc.response["Error"]["Code"]
            if error_code in ("NotAuthorizedException", "InvalidParameterException"):
                raise ValueError("Invalid or expired refresh token") from exc
            logger.exception("Cognito refresh_token failed")
            raise RuntimeError("Token refresh failed") from exc

        return response["AuthenticationResult"]

    # ── Attribute updates ─────────────────────────────────────────────────────

    def update_user_attributes(self, email: str, attributes: dict[str, str]) -> None:
        """Update custom Cognito attributes (e.g. node_id after UFID is issued)."""
        user_attrs = [{"Name": k, "Value": v} for k, v in attributes.items()]
        try:
            self._client.admin_update_user_attributes(
                UserPoolId=self._pool_id,
                Username=email,
                UserAttributes=user_attrs,
            )
        except ClientError as exc:
            logger.exception("admin_update_user_attributes failed")
            raise RuntimeError("Failed to update user attributes") from exc

    # ── User deletion ─────────────────────────────────────────────────────────

    def admin_delete_user(self, email: str) -> None:
        """Delete a Cognito user by email/username. Best-effort — swallows UserNotFoundException."""
        try:
            self._client.admin_delete_user(
                UserPoolId=self._pool_id,
                Username=email,
            )
        except ClientError as exc:
            if exc.response["Error"]["Code"] == "UserNotFoundException":
                return
            logger.exception("admin_delete_user failed for %s", email)
            raise RuntimeError("Failed to delete authentication account") from exc

    # ── Change password (authenticated) ───────────────────────────────────────

    def change_password(
        self, access_token: str, previous_password: str, proposed_password: str
    ) -> None:
        """Change password for the currently signed-in user (Cognito ChangePassword)."""
        try:
            self._client.change_password(
                AccessToken=access_token,
                PreviousPassword=previous_password,
                ProposedPassword=proposed_password,
            )
        except ClientError as exc:
            error_code = exc.response["Error"]["Code"]
            if error_code == "NotAuthorizedException":
                raise ValueError("Current password is incorrect") from exc
            if error_code == "InvalidPasswordException":
                raise ValueError(
                    "New password does not meet the password policy"
                ) from exc
            if error_code == "LimitExceededException":
                raise ValueError(
                    "Too many attempts. Please try again later."
                ) from exc
            logger.exception("Cognito change_password failed")
            raise RuntimeError("Password change failed") from exc

    # ── Email confirmation ────────────────────────────────────────────────────

    def confirm_sign_up(self, email: str, code: str) -> None:
        try:
            self._client.confirm_sign_up(
                ClientId=self._client_id,
                Username=email,
                ConfirmationCode=code,
            )
        except ClientError as exc:
            error_code = exc.response["Error"]["Code"]
            if error_code == "CodeMismatchException":
                raise ValueError("Incorrect verification code") from exc
            if error_code == "ExpiredCodeException":
                raise ValueError("Verification code has expired. Request a new one.") from exc
            logger.exception("confirm_sign_up failed")
            raise RuntimeError("Email confirmation failed") from exc

    # ── Password reset ────────────────────────────────────────────────────────

    def forgot_password(self, email: str) -> None:
        """Trigger Cognito to send a reset code to the user's email."""
        try:
            self._client.forgot_password(
                ClientId=self._client_id,
                Username=email,
            )
        except ClientError as exc:
            # Don't reveal whether the email exists
            logger.warning("forgot_password call failed (may be unknown user): %s", exc)

    def confirm_forgot_password(
        self, email: str, code: str, new_password: str
    ) -> None:
        try:
            self._client.confirm_forgot_password(
                ClientId=self._client_id,
                Username=email,
                ConfirmationCode=code,
                Password=new_password,
            )
        except ClientError as exc:
            error_code = exc.response["Error"]["Code"]
            if error_code == "CodeMismatchException":
                raise ValueError("Incorrect reset code") from exc
            if error_code == "ExpiredCodeException":
                raise ValueError("Reset code has expired. Request a new one.") from exc
            logger.exception("confirm_forgot_password failed")
            raise RuntimeError("Password reset failed") from exc


@lru_cache(maxsize=1)
def get_cognito_service() -> CognitoService:
    return CognitoService()
