# AWS Organizations (decision S13): shared, dev, staging and prod accounts, and service control
# policies applied to every member account: stay in ap-south-1/ap-south-2, never use root, never
# leave the organisation, never disable CloudTrail. Run from the management account.

variable "accounts" {
  description = "Account name to its root email address."
  type        = map(string)
}

variable "allowed_regions" {
  type    = list(string)
  default = ["ap-south-1", "ap-south-2"]
}

resource "aws_organizations_organization" "this" {
  feature_set                   = "ALL"
  enabled_policy_types          = ["SERVICE_CONTROL_POLICY"]
  aws_service_access_principals = ["cloudtrail.amazonaws.com", "sso.amazonaws.com"]
}

resource "aws_organizations_organizational_unit" "workloads" {
  name      = "workloads"
  parent_id = aws_organizations_organization.this.roots[0].id
}

resource "aws_organizations_account" "this" {
  for_each                   = var.accounts
  name                       = each.key
  email                      = each.value
  parent_id                  = aws_organizations_organizational_unit.workloads.id
  role_name                  = "OrganizationAccountAccessRole"
  iam_user_access_to_billing = "DENY"
  close_on_deletion          = false
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_organizations_policy" "guardrails" {
  name = "workload-guardrails"
  type = "SERVICE_CONTROL_POLICY"
  content = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "RegionLock"
        Effect   = "Deny"
        Resource = "*"
        # Global services have no region; they are exempt so IAM, CloudFront, Route 53 and
        # us-east-1 certificates for CloudFront keep working.
        NotAction = [
          "iam:*", "organizations:*", "sts:*", "support:*", "cloudfront:*", "route53:*",
          "route53domains:*", "acm:*", "waf:*", "wafv2:*", "budgets:*", "ce:*", "health:*",
          "trustedadvisor:*", "account:*",
        ]
        Condition = { StringNotEquals = { "aws:RequestedRegion" = var.allowed_regions } }
      },
      {
        Sid       = "NoRoot"
        Effect    = "Deny"
        Action    = "*"
        Resource  = "*"
        Condition = { StringLike = { "aws:PrincipalArn" = "arn:aws:iam::*:root" } }
      },
      {
        Sid      = "StayInOrganization"
        Effect   = "Deny"
        Action   = ["organizations:LeaveOrganization"]
        Resource = "*"
      },
      {
        Sid      = "KeepAuditTrail"
        Effect   = "Deny"
        Action   = ["cloudtrail:StopLogging", "cloudtrail:DeleteTrail", "cloudtrail:UpdateTrail"]
        Resource = "*"
      },
    ]
  })
}

resource "aws_organizations_policy_attachment" "workloads" {
  policy_id = aws_organizations_policy.guardrails.id
  target_id = aws_organizations_organizational_unit.workloads.id
}

output "account_ids" {
  value = { for k, a in aws_organizations_account.this : k => a.id }
}
