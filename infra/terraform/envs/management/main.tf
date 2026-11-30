# The management account (decision S13): the organisation, its four workload accounts and the
# guardrail SCPs. Applied by a person with management-account access, never by CI.

terraform {
  required_version = ">= 1.9"
  backend "s3" {}
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.68"
    }
  }
}

variable "account_emails" {
  description = "Root email per account: shared, dev, staging, prod."
  type        = map(string)
}

provider "aws" {
  region = "ap-south-1"
}

module "organization" {
  source   = "../../modules/org-account"
  accounts = var.account_emails
}

output "account_ids" {
  value = module.organization.account_ids
}
