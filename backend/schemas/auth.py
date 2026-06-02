from pydantic import BaseModel, EmailStr, Field


class SignInRequest(BaseModel):
    """
    Credentials for signing in.
    email + password maps directly to Cognito USER_PASSWORD_AUTH flow.
    """
    email: EmailStr
    password: str = Field(min_length=8)


class SignInResponse(BaseModel):
    access_token: str
    id_token: str
    refresh_token: str
    expires_in: int          # seconds until access_token expires
    token_type: str = "Bearer"


class RefreshRequest(BaseModel):
    refresh_token: str


class RefreshResponse(BaseModel):
    access_token: str
    id_token: str
    expires_in: int
    token_type: str = "Bearer"


class ConfirmEmailRequest(BaseModel):
    """Confirm email with the 6-digit code Cognito sends on registration."""
    email: EmailStr
    confirmation_code: str = Field(min_length=6, max_length=6)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    email: EmailStr
    confirmation_code: str = Field(min_length=6, max_length=6)
    new_password: str = Field(min_length=8)


class ChangePasswordRequest(BaseModel):
    """Authenticated password change — caller proves they know the current one."""
    current_password: str = Field(min_length=8)
    new_password: str = Field(min_length=8)
