resource "aws_iam_role_policy" "github_actions_publish_ecr_scan" {
  name = "afiliaciones-prod-github-actions-publish-ecr-scan"
  role = "afiliaciones-prod-github-actions-publish"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadImageScanFindingsForProdBuild"
        Effect   = "Allow"
        Action   = "ecr:DescribeImageScanFindings"
        Resource = "arn:aws:ecr:us-east-2:564914947461:repository/afiliaciones-prod-app"
      }
    ]
  })
}
