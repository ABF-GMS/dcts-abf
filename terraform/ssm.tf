locals {
  ssm_prefix = "/${var.project}/${var.environment}"
}

resource "aws_ssm_parameter" "cognito_user_pool_id" {
  name  = "${local.ssm_prefix}/cognito/user_pool_id"
  type  = "String"
  value = aws_cognito_user_pool.main.id
  tags  = local.common_tags
}

resource "aws_ssm_parameter" "cognito_client_id" {
  name  = "${local.ssm_prefix}/cognito/client_id"
  type  = "String"
  value = aws_cognito_user_pool_client.backend.id
  tags  = local.common_tags
}

resource "aws_ssm_parameter" "s3_bucket_name" {
  name  = "${local.ssm_prefix}/s3/documents_bucket"
  type  = "String"
  value = aws_s3_bucket.documents.id
  tags  = local.common_tags
}

resource "aws_ssm_parameter" "cloudfront_domain" {
  name  = "${local.ssm_prefix}/cloudfront/domain"
  type  = "String"
  value = aws_cloudfront_distribution.documents.domain_name
  tags  = local.common_tags
}

resource "aws_ssm_parameter" "cloudfront_key_pair_id" {
  name  = "${local.ssm_prefix}/cloudfront/key_pair_id"
  type  = "String"
  value = aws_cloudfront_public_key.backend.id
  tags  = local.common_tags
}

# CloudFront private key stored as SecureString so it's encrypted at rest
resource "aws_ssm_parameter" "cloudfront_private_key" {
  name  = "${local.ssm_prefix}/cloudfront/private_key"
  type  = "SecureString"
  value = tls_private_key.cf_signing.private_key_pem
  tags  = local.common_tags
}
