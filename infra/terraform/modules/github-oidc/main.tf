# GitHub Actions authenticates to AWS with OIDC, never with stored keys (R0-11 Verify:
# `aws sts get-caller-identity` from a workflow). The role trusts only this repository, and only
# the branches or environments listed.

variable "name" {
  description = "Role name, e.g. github-deploy-staging."
  type        = string
}

variable "repository" {
  description = "owner/repo"
  type        = string
}

variable "subjects" {
  description = "Allowed token subjects, e.g. repo:owner/repo:environment:staging."
  type        = list(string)
}

variable "policy_json" {
  description = "What the workflow may do once it has the role."
  type        = string
}

variable "create_provider" {
  description = "The OIDC provider exists once per account."
  type        = bool
  default     = true
}

data "aws_caller_identity" "current" {}

resource "aws_iam_openid_connect_provider" "github" {
  count           = var.create_provider ? 1 : 0
  url             = "https://token.actions.githubusercontent.com"
  client_id_list  = ["sts.amazonaws.com"]
  thumbprint_list = ["ffffffffffffffffffffffffffffffffffffffff"] # AWS validates GitHub's chain itself
}

locals {
  provider_arn = var.create_provider ? aws_iam_openid_connect_provider.github[0].arn : "arn:aws:iam::${data.aws_caller_identity.current.account_id}:oidc-provider/token.actions.githubusercontent.com"
}

resource "aws_iam_role" "this" {
  name                 = var.name
  max_session_duration = 3600
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = local.provider_arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = { "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com" }
        StringLike   = { "token.actions.githubusercontent.com:sub" = var.subjects }
      }
    }]
  })
}

resource "aws_iam_role_policy" "this" {
  role   = aws_iam_role.this.id
  policy = var.policy_json
}

output "role_arn" {
  value = aws_iam_role.this.arn
}
