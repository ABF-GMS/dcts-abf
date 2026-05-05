output "cognito_user_pool_id" {
  description = "Cognito User Pool ID"
  value       = aws_cognito_user_pool.main.id
}

output "cognito_user_pool_arn" {
  description = "Cognito User Pool ARN"
  value       = aws_cognito_user_pool.main.arn
}

output "cognito_client_id" {
  description = "Cognito App Client ID"
  value       = aws_cognito_user_pool_client.backend.id
}

output "cognito_jwks_uri" {
  description = "JWKS endpoint for JWT verification"
  value       = "https://cognito-idp.${var.aws_region}.amazonaws.com/${aws_cognito_user_pool.main.id}/.well-known/jwks.json"
}

output "s3_bucket_name" {
  description = "S3 bucket for document uploads"
  value       = aws_s3_bucket.documents.id
}

output "cloudfront_domain" {
  description = "CloudFront distribution domain for document access"
  value       = aws_cloudfront_distribution.documents.domain_name
}

output "cloudfront_key_pair_id" {
  description = "CloudFront key pair ID for signed URL generation"
  value       = aws_cloudfront_public_key.backend.id
}

output "backend_role_arn" {
  description = "IAM role ARN for the FastAPI backend"
  value       = aws_iam_role.backend.arn
}
