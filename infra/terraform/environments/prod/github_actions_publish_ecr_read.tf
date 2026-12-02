resource "aws_iam_role_policy" "github_actions_publish_ecr_config_read" {
  name = "afiliaciones-prod-github-actions-publish-ecr-config-read"
  role = "afiliaciones-prod-github-actions-publish"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadImageConfigBlobForLabelVerification"
        Effect   = "Allow"
        Action   = "ecr:GetDownloadUrlForLayer"
        Resource = "arn:aws:ecr:us-east-2:564914947461:repository/afiliaciones-prod-app"
      }
    ]
  })
}
