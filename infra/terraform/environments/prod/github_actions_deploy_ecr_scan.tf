resource "aws_iam_role_policy" "github_actions_deploy_ecr_scan" {
  name = "afiliaciones-prod-github-actions-deploy-ecr-scan"
  role = "afiliaciones-prod-github-actions-deploy"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadImageScanFindingsForProdDeployment"
        Effect   = "Allow"
        Action   = "ecr:DescribeImageScanFindings"
        Resource = "arn:aws:ecr:us-east-2:564914947461:repository/afiliaciones-prod-app"
      }
    ]
  })
}
