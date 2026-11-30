# Staging (plan §9): the R0 exit-gate environment, applied by CI from main. Mirrors prod at small
# sizes: single-AZ database, one NAT gateway, one task per service.
# terraform init -backend-config=backend.hcl, then plan and apply (infra/docs/bootstrap.md).

terraform {
  required_version = ">= 1.9"
  backend "s3" {}
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.68"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
    tls = {
      source  = "hashicorp/tls"
      version = "~> 4.1"
    }
  }
}

variable "domain" {
  type    = string
  default = "staging.brand.example"
}

variable "mail_domain" {
  type    = string
  default = "brand.example"
}

variable "image_registry" {
  type = string
}

variable "alarm_emails" {
  type = list(string)
}

# Optional ways for alarms to reach a person besides email (FG-30): a paging tool's or a chat
# relay's HTTPS URL (a secret: TF_VAR_alarm_https_endpoints in the applying shell, never a
# tfvars file) and phone numbers.
variable "alarm_https_endpoints" {
  type      = list(string)
  default   = []
  sensitive = true
}

variable "alarm_sms_numbers" {
  type    = list(string)
  default = []
}

variable "finance_alert_emails" {
  type = list(string)
}

variable "staff_email_domains" {
  type = list(string)
}

# saas or company (docs/design/platform-mode.md); the owner's choice per deployment.
variable "platform_mode" {
  type    = string
  default = "saas"
}

# combined, materials or projects (docs/design/editions.md); the product this deployment is.
variable "platform_edition" {
  type    = string
  default = "materials"
}

variable "ses_test_inboxes" {
  type    = list(string)
  default = []
}

variable "github_repository" {
  description = "owner/repo allowed to deploy here."
  type        = string
}

locals {
  tags = { project = "brand-platform", environment = "staging", managed_by = "terraform" }
}

provider "aws" {
  region = "ap-south-1"
  default_tags {
    tags = local.tags
  }
}

# CloudFront certificates live in us-east-1.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags {
    tags = local.tags
  }
}

data "aws_caller_identity" "current" {}

resource "aws_route53_zone" "this" {
  name = var.domain
}

module "platform" {
  source               = "../../modules/platform"
  environment          = "staging"
  domain               = var.domain
  zone_id              = aws_route53_zone.this.zone_id
  mail_domain          = var.mail_domain
  image_registry       = var.image_registry
  alarm_emails         = var.alarm_emails
  finance_alert_emails = var.finance_alert_emails
  staff_email_domains  = var.staff_email_domains
  platform_mode        = var.platform_mode
  platform_edition     = var.platform_edition
  ses_test_inboxes     = var.ses_test_inboxes
  test_hooks           = true
  # The mock aggregator until Razorpay test keys arrive (D11); then set "razorpay" and add the
  # keys (infra/docs/bootstrap.md, step 7).
  payments_provider = "mock"

  # FG-30: none unless set.
  alarm_https_endpoints = var.alarm_https_endpoints
  alarm_sms_numbers     = var.alarm_sms_numbers

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
}

# CI deploys staging on merge to main (R0-12): register task definitions, run migrations as a
# one-off task, update services, read the outputs. Then it runs the smoke suite (R0-16), which
# reads the smoke secret and queries Athena. Nothing else.
module "deploy_role" {
  source     = "../../modules/github-oidc"
  name       = "github-deploy-staging"
  repository = var.github_repository
  subjects   = ["repo:${var.github_repository}:environment:staging", "repo:${var.github_repository}:ref:refs/heads/main"]
  policy_json = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["ecs:RegisterTaskDefinition", "ecs:DescribeTaskDefinition", "ecs:DescribeServices", "ecs:UpdateService", "ecs:RunTask", "ecs:DescribeTasks", "ecs:ListTasks", "ecs:DescribeClusters"]
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["iam:PassRole"]
        Resource = concat(values(module.platform.execution_role_arns), values(module.platform.task_role_arns))
      },
      {
        Effect   = "Allow"
        Action   = ["logs:GetLogEvents", "logs:FilterLogEvents"]
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = module.platform.smoke_secret_arn
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey"]
        Resource = module.platform.kms_key_arn
      },
      {
        Effect   = "Allow"
        Action   = ["athena:StartQueryExecution", "athena:GetQueryExecution", "athena:GetQueryResults"]
        Resource = "arn:aws:athena:ap-south-1:${data.aws_caller_identity.current.account_id}:workgroup/${module.platform.athena_workgroup}"
      },
      {
        Effect   = "Allow"
        Action   = ["glue:GetDatabase", "glue:GetTable", "glue:GetPartitions"]
        Resource = "*"
      },
      {
        # Athena reads the events and writes its results under athena-results/.
        Effect   = "Allow"
        Action   = ["s3:GetObject", "s3:ListBucket", "s3:GetBucketLocation", "s3:PutObject"]
        Resource = [module.platform.lake_bucket_arn, "${module.platform.lake_bucket_arn}/*"]
      },
    ]
  })
}

output "name_servers" {
  description = "Delegate the staging zone to these from the parent domain."
  value       = aws_route53_zone.this.name_servers
}

output "public_urls" {
  value = module.platform.public_urls
}

output "deploy_role_arn" {
  value = module.deploy_role.role_arn
}

output "cluster_name" {
  value = module.platform.cluster_name
}

output "task_families" {
  value = module.platform.task_families
}

output "private_subnet_ids" {
  value = module.platform.private_subnet_ids
}

output "tasks_security_group_id" {
  value = module.platform.tasks_security_group_id
}

output "db_proxy_endpoint" {
  value = module.platform.db_proxy_endpoint
}

output "db_master_secret_arn" {
  value = module.platform.db_master_secret_arn
}

output "secret_arns" {
  value = module.platform.secret_arns
}

output "tools_task_family" {
  description = "Run once after the first apply, and to rotate database passwords (infra/docs)."
  value       = module.platform.tools_task_family
}

output "smoke_secret_arn" {
  value = module.platform.smoke_secret_arn
}

output "athena_workgroup" {
  value = module.platform.athena_workgroup
}

output "athena_database" {
  value = module.platform.athena_database
}
