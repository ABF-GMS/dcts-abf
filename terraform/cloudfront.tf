resource "aws_cloudfront_distribution" "documents" {
  enabled             = true
  comment             = "DCTS ${var.environment} document delivery"
  default_root_object = ""
  price_class         = "PriceClass_200"   # US, Europe, Asia (covers ap-south-1 viewers)

  origin {
    domain_name              = aws_s3_bucket.documents.bucket_regional_domain_name
    origin_id                = "S3-${aws_s3_bucket.documents.id}"
    origin_access_control_id = aws_cloudfront_origin_access_control.documents.id
  }

  default_cache_behavior {
    target_origin_id       = "S3-${aws_s3_bucket.documents.id}"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]

    forwarded_values {
      query_string = false
      cookies {
        forward = "none"
      }
    }

    # Documents don't change often; cache for 1 day
    min_ttl     = 0
    default_ttl = 86400
    max_ttl     = 86400

    # Require signed URLs — only the backend issues them, so only approved
    # users with a valid presigned URL can retrieve documents
    trusted_key_groups = [aws_cloudfront_key_group.backend.id]
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    cloudfront_default_certificate = true
  }

  tags = local.common_tags
}

# CloudFront key pair for signing URLs
# The backend uses the private key to generate presigned CloudFront URLs
resource "aws_cloudfront_public_key" "backend" {
  name        = "${var.project}-${var.environment}-cf-pubkey"
  comment     = "Public key for DCTS backend to sign CloudFront URLs"
  encoded_key = tls_private_key.cf_signing.public_key_pem
}

resource "aws_cloudfront_key_group" "backend" {
  name    = "${var.project}-${var.environment}-cf-keygroup"
  comment = "Key group for signed URL delivery"
  items   = [aws_cloudfront_public_key.backend.id]
}

# Generate an RSA key pair for CloudFront URL signing
resource "tls_private_key" "cf_signing" {
  algorithm = "RSA"
  rsa_bits  = 2048
}
