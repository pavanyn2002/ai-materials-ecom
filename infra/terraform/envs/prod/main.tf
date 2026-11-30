# Production (plan §9): written in R0 but NOT applied (plan §10). Same composition as staging at
# production sizes: Multi-AZ database, a NAT gateway per AZ, a Redis replica, two tasks per
# service. R1 enables it after a reviewed plan and a manual-approval workflow (R0-12).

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

variable "github_repository" {
  type = string
}

locals {
  tags = { project = "brand-platform", environment = "prod", managed_by = "terraform" }
}

provider "aws" {
  region = "ap-south-1"
  default_tags {
    tags = local.tags
  }
}

provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"
  default_tags {
    tags = local.tags
  }
}

resource "aws_route53_zone" "this" {
  name = var.domain
}

module "platform" {
  source               = "../../modules/platform"
  environment          = "prod"
  domain               = var.domain
  zone_id              = aws_route53_zone.this.zone_id
  mail_domain          = var.domain
  image_registry       = var.image_registry
  alarm_emails         = var.alarm_emails
  finance_alert_emails = var.finance_alert_emails
  staff_email_domains  = var.staff_email_domains
  platform_mode        = var.platform_mode
  platform_edition     = var.platform_edition
  vpc_cidr             = "10.30.0.0/16"
  nat_per_az           = true
  db_instance_class    = "db.r7g.large"
  db_multi_az          = true
  redis_replicas       = 1
  desired_count        = 2

  # FG-30: none unless set.
  alarm_https_endpoints = var.alarm_https_endpoints
  alarm_sms_numbers     = var.alarm_sms_numbers

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
}

# Production deploys only from the protected `production` GitHub environment, which needs a
# manual approval (R0-12).
module "deploy_role" {
  source     = "../../modules/github-oidc"
  name       = "github-deploy-prod"
  repository = var.github_repository
  subjects   = ["repo:${var.github_repository}:environment:prod"]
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
    ]
  })
}

output "name_servers" {
  value = aws_route53_zone.this.name_servers
}

output "public_urls" {
  value = module.platform.public_urls
}

output "tools_task_family" {
  value = module.platform.tools_task_family
}
