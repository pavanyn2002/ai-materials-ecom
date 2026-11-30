# The shared account (decision S13): container images for every environment, the role CI uses
# to push them; workload accounts pull images across accounts. The Terraform state bucket, its key
# and the terraform-state role live here too, but are made by hand before any backend exists
# (infra/docs/bootstrap.md, step 2).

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

variable "github_repository" {
  type = string
}

variable "workload_account_ids" {
  description = "Accounts whose ECS tasks pull images (staging, prod, dev)."
  type        = list(string)
}

locals {
  deployables = ["identity", "payments", "comms", "core-api", "workers", "ops", "tools"]
}

provider "aws" {
  region = "ap-south-1"
  default_tags {
    tags = { project = "brand-platform", environment = "shared", managed_by = "terraform" }
  }
}

resource "aws_ecr_repository" "this" {
  for_each             = toset(local.deployables)
  name                 = "brand/${each.key}"
  image_tag_mutability = "IMMUTABLE"
  image_scanning_configuration {
    scan_on_push = true
  }
  encryption_configuration {
    encryption_type = "KMS"
  }
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Keep the last 50 images"
      selection    = { tagStatus = "any", countType = "imageCountMoreThan", countNumber = 50 }
      action       = { type = "expire" }
    }]
  })
}

resource "aws_ecr_repository_policy" "pull" {
  for_each   = aws_ecr_repository.this
  repository = each.value.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "WorkloadAccountsPull"
      Effect    = "Allow"
      Principal = { AWS = [for id in var.workload_account_ids : "arn:aws:iam::${id}:root"] }
      Action    = ["ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer", "ecr:BatchCheckLayerAvailability"]
    }]
  })
}

module "push_role" {
  source     = "../../modules/github-oidc"
  name       = "github-push-images"
  repository = var.github_repository
  subjects   = ["repo:${var.github_repository}:ref:refs/heads/main", "repo:${var.github_repository}:environment:*"]
  policy_json = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["ecr:GetAuthorizationToken"], Resource = "*" },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:DescribeImages", "ecr:DescribeImageScanFindings"]
        Resource = [for r in aws_ecr_repository.this : r.arn]
      },
    ]
  })
}

output "registry" {
  value = split("/", aws_ecr_repository.this["identity"].repository_url)[0]
}

output "push_role_arn" {
  value = module.push_role.role_arn
}
