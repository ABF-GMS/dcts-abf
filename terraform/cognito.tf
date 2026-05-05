resource "aws_cognito_user_pool" "main" {
  name = "${var.project}-${var.environment}-user-pool"

  # Username is the firm's license_no (Manufacturer) or xln_id (C&F)
  # We use email as the sign-in alias alongside the username
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  password_policy {
    minimum_length                   = 8
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = false
    temporary_password_validity_days = 7
  }

  # Email verification on sign-up
  verification_message_template {
    default_email_option = "CONFIRM_WITH_CODE"
    email_subject        = "DCTS – Verify your email"
    email_message        = "Your DCTS verification code is: {####}"
  }

  # Store node_id and node_type as custom attributes on the Cognito user
  # These are embedded in the JWT and used by the backend for RBAC
  schema {
    name                     = "node_id"
    attribute_data_type      = "String"
    mutable                  = true
    required                 = false
    string_attribute_constraints {
      min_length = 1
      max_length = 50
    }
  }

  schema {
    name                     = "node_type"
    attribute_data_type      = "String"
    mutable                  = true
    required                 = false
    string_attribute_constraints {
      min_length = 1
      max_length = 50
    }
  }

  # Standard email schema (required for email login)
  schema {
    name                = "email"
    attribute_data_type = "String"
    mutable             = true
    required            = true
    string_attribute_constraints {
      min_length = 5
      max_length = 255
    }
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  tags = local.common_tags
}

# App client used by the FastAPI backend to call InitiateAuth
resource "aws_cognito_user_pool_client" "backend" {
  name         = "${var.project}-${var.environment}-backend-client"
  user_pool_id = aws_cognito_user_pool.main.id

  # No client secret — backend uses SRP/USER_PASSWORD_AUTH; secret would
  # require HMAC signing on every call which adds complexity for no gain here
  generate_secret = false

  explicit_auth_flows = [
    "ALLOW_USER_PASSWORD_AUTH",
    "ALLOW_REFRESH_TOKEN_AUTH",
    "ALLOW_USER_SRP_AUTH",
  ]

  # Token validity
  access_token_validity  = 1    # hours
  id_token_validity      = 1    # hours
  refresh_token_validity = 30   # days

  token_validity_units {
    access_token  = "hours"
    id_token      = "hours"
    refresh_token = "days"
  }

  # Custom attributes we want surfaced in the ID token
  read_attributes = [
    "email",
    "email_verified",
    "custom:node_id",
    "custom:node_type",
  ]

  write_attributes = [
    "email",
    "custom:node_id",
    "custom:node_type",
  ]

  prevent_user_existence_errors = "ENABLED"
}

# Cognito domain for hosted UI (optional for Phase 1 but useful for testing)
resource "aws_cognito_user_pool_domain" "main" {
  domain       = "${var.project}-${var.environment}-auth"
  user_pool_id = aws_cognito_user_pool.main.id
}
