resource "random_id" "bucket_suffix" {
  byte_length = 4
}

resource "aws_s3_bucket" "documents" {
  bucket = "${var.project}-${var.environment}-documents-${random_id.bucket_suffix.hex}"

  tags = local.common_tags
}

# Block all public access — docs are served only through CloudFront
resource "aws_s3_bucket_public_access_block" "documents" {
  bucket = aws_s3_bucket.documents.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "documents" {
  bucket = aws_s3_bucket.documents.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "documents" {
  bucket = aws_s3_bucket.documents.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# CORS — allows the Next.js frontend to PUT directly to S3 via presigned URLs
resource "aws_s3_bucket_cors_configuration" "documents" {
  bucket = aws_s3_bucket.documents.id

  cors_rule {
    allowed_headers = ["*"]
    allowed_methods = ["PUT", "GET", "HEAD"]
    allowed_origins = ["*"]   # Tighten to frontend domain in prod
    expose_headers  = ["ETag"]
    max_age_seconds = 3000
  }
}

# Lifecycle: move older versions to cheaper storage after 90 days
resource "aws_s3_bucket_lifecycle_configuration" "documents" {
  bucket = aws_s3_bucket.documents.id

  rule {
    id     = "archive-old-versions"
    status = "Enabled"

    filter {}

    noncurrent_version_transition {
      noncurrent_days = 90
      storage_class   = "STANDARD_IA"
    }
  }

  # Prescriptions are read when the sale is recorded and deleted immediately
  # afterwards. This is the backstop for the ones that deletion misses: a
  # preview the pharmacist abandoned, or a crash between reading and deleting.
  # Nothing here should still exist a day later.
  rule {
    id     = "expire-prescription-images"
    status = "Enabled"

    filter {
      prefix = "documents/prescription/"
    }

    expiration {
      days = 1
    }

    noncurrent_version_expiration {
      noncurrent_days = 1
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

# Origin Access Control — CloudFront authenticates to S3 with this
resource "aws_cloudfront_origin_access_control" "documents" {
  name                              = "${var.project}-${var.environment}-docs-oac"
  description                       = "OAC for DCTS documents bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Bucket policy: allow only CloudFront (via OAC) to GetObject
resource "aws_s3_bucket_policy" "documents" {
  bucket = aws_s3_bucket.documents.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "AllowCloudFrontServicePrincipal"
        Effect = "Allow"
        Principal = {
          Service = "cloudfront.amazonaws.com"
        }
        Action   = "s3:GetObject"
        Resource = "${aws_s3_bucket.documents.arn}/*"
        Condition = {
          StringEquals = {
            "AWS:SourceArn" = aws_cloudfront_distribution.documents.arn
          }
        }
      },
      {
        Sid    = "AllowBackendPutObject"
        Effect = "Allow"
        Principal = {
          AWS = aws_iam_role.backend.arn
        }
        Action   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
        Resource = "${aws_s3_bucket.documents.arn}/*"
      }
    ]
  })

  # Policy references the CloudFront distribution — ensure it exists first
  depends_on = [aws_cloudfront_distribution.documents]
}
