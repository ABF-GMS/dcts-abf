# IAM role assumed by the FastAPI backend (Fargate task or local dev via profile)
resource "aws_iam_role" "backend" {
  name = "${var.project}-${var.environment}-backend-role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # ECS Fargate task assumption (Phase 1+)
        Effect    = "Allow"
        Principal = { Service = "ecs-tasks.amazonaws.com" }
        Action    = "sts:AssumeRole"
      },
      {
        # Allow the current IAM user/dev to assume this role locally for testing
        Effect    = "Allow"
        Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }
        Action    = "sts:AssumeRole"
      }
    ]
  })

  tags = local.common_tags
}

# S3 access — scoped to the documents bucket only
resource "aws_iam_role_policy" "backend_s3" {
  name = "s3-documents-access"
  role = aws_iam_role.backend.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "s3:PutObject",
          "s3:GetObject",
          "s3:DeleteObject",
          # Prescription images are deleted once read, and the bucket is
          # versioned, so every version of the key has to go with them.
          "s3:DeleteObjectVersion",
          "s3:HeadObject",
        ]
        Resource = "${aws_s3_bucket.documents.arn}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["s3:ListBucket", "s3:ListBucketVersions"]
        Resource = aws_s3_bucket.documents.arn
      }
    ]
  })
}

# Cognito access — backend needs to create/update users and call InitiateAuth
resource "aws_iam_role_policy" "backend_cognito" {
  name = "cognito-userpool-access"
  role = aws_iam_role.backend.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "cognito-idp:AdminCreateUser",
          "cognito-idp:AdminSetUserPassword",
          "cognito-idp:AdminUpdateUserAttributes",
          "cognito-idp:AdminGetUser",
          # Called when an admin deletes a firm or an inspector
          # (routers/admin.py -> CognitoService.admin_delete_user).
          "cognito-idp:AdminDeleteUser",
          "cognito-idp:AdminInitiateAuth",
          "cognito-idp:AdminDisableUser",
          "cognito-idp:AdminEnableUser",
          "cognito-idp:ListUsers",
        ]
        Resource = aws_cognito_user_pool.main.arn
      }
    ]
  })
}

# SSM read access — backend reads its own config from Parameter Store at startup
resource "aws_iam_role_policy" "backend_ssm" {
  name = "ssm-parameters-read"
  role = aws_iam_role.backend.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "ssm:GetParameter",
          "ssm:GetParameters",
          "ssm:GetParametersByPath",
        ]
        Resource = "arn:aws:ssm:${var.aws_region}:${data.aws_caller_identity.current.account_id}:parameter/${var.project}/${var.environment}/*"
      }
    ]
  })
}

# Textract — OCR for the registration document checks
# (DocumentVerificationService.detect_document_text).
#
# Resource must be "*": Textract exposes no resource type to scope an action
# to, so least privilege here means the narrowest action list rather than a
# narrower resource. DetectDocumentText is the only call the backend makes.
#
# The S3 read is NOT granted here. For the synchronous API, Textract fetches
# the object under the caller's own permissions, which the s3-documents-access
# policy above already covers; there is no Textract service principal to add
# to the bucket policy. If the bucket ever moves from SSE-S3 (AES256) to a
# customer-managed KMS key, this role will also need kms:Decrypt on that key.
#
# The async path (StartDocumentAnalysis / GetDocumentAnalysis, for multi-page
# or >10MB PDFs) is deliberately left out — the code does not call it, and the
# actions alone would not be enough to make it work: it also needs an SNS
# topic, a Textract service role to publish to it, and iam:PassRole. Add all
# of that together, if and when the service switches.
resource "aws_iam_role_policy" "backend_textract" {
  name = "textract-document-ocr"
  role = aws_iam_role.backend.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["textract:DetectDocumentText"]
        Resource = "*"
      }
    ]
  })
}

data "aws_caller_identity" "current" {}
