# WAF on the public ALB (R0-15): AWS managed rule groups, and rate limits at the edge for OTP and
# sign-in, so a burst to /v1/auth/otp/request gets 429 before it reaches Identity (R0-15 Verify).
# Identity keeps its own per-contact and per-IP limits behind this.

variable "name" {
  type = string
}

variable "alb_arn" {
  type = string
}

variable "otp_limit_per_5min" {
  description = "Requests per IP per 5 minutes to /v1/auth/otp/*."
  type        = number
  default     = 100
}

variable "auth_limit_per_5min" {
  description = "Requests per IP per 5 minutes to /v1/auth/*."
  type        = number
  default     = 300
}

variable "log_retention_days" {
  type    = number
  default = 90
}

locals {
  managed = {
    "AWSManagedRulesAmazonIpReputationList" = 10
    "AWSManagedRulesCommonRuleSet"          = 20
    "AWSManagedRulesKnownBadInputsRuleSet"  = 30
    "AWSManagedRulesSQLiRuleSet"            = 40
  }
}

resource "aws_wafv2_web_acl" "this" {
  name  = var.name
  scope = "REGIONAL"

  default_action {
    allow {}
  }

  custom_response_body {
    key          = "rate_limited"
    content_type = "APPLICATION_JSON"
    content      = "{\"error\":{\"code\":\"RATE_LIMITED\",\"message\":\"Too many requests. Try again in a few minutes.\"}}"
  }

  rule {
    name     = "otp-rate"
    priority = 1
    action {
      block {
        custom_response {
          response_code            = 429
          custom_response_body_key = "rate_limited"
        }
      }
    }
    statement {
      rate_based_statement {
        limit                 = var.otp_limit_per_5min
        aggregate_key_type    = "IP"
        evaluation_window_sec = 300
        scope_down_statement {
          byte_match_statement {
            search_string         = "/v1/auth/otp/"
            positional_constraint = "STARTS_WITH"
            field_to_match {
              uri_path {}
            }
            text_transformation {
              priority = 0
              type     = "LOWERCASE"
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.name}-otp-rate"
      sampled_requests_enabled   = true
    }
  }

  rule {
    name     = "auth-rate"
    priority = 2
    action {
      block {
        custom_response {
          response_code            = 429
          custom_response_body_key = "rate_limited"
        }
      }
    }
    statement {
      rate_based_statement {
        limit                 = var.auth_limit_per_5min
        aggregate_key_type    = "IP"
        evaluation_window_sec = 300
        scope_down_statement {
          byte_match_statement {
            search_string         = "/v1/auth/"
            positional_constraint = "STARTS_WITH"
            field_to_match {
              uri_path {}
            }
            text_transformation {
              priority = 0
              type     = "LOWERCASE"
            }
          }
        }
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "${var.name}-auth-rate"
      sampled_requests_enabled   = true
    }
  }

  dynamic "rule" {
    for_each = local.managed
    content {
      name     = rule.key
      priority = rule.value
      override_action {
        none {}
      }
      statement {
        managed_rule_group_statement {
          name        = rule.key
          vendor_name = "AWS"
          # Webhooks and template bodies legitimately carry large JSON.
          dynamic "rule_action_override" {
            for_each = rule.key == "AWSManagedRulesCommonRuleSet" ? ["SizeRestrictions_BODY"] : []
            content {
              name = rule_action_override.value
              action_to_use {
                count {}
              }
            }
          }
        }
      }
      visibility_config {
        cloudwatch_metrics_enabled = true
        metric_name                = "${var.name}-${rule.key}"
        sampled_requests_enabled   = true
      }
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = var.name
    sampled_requests_enabled   = true
  }
}

resource "aws_wafv2_web_acl_association" "alb" {
  resource_arn = var.alb_arn
  web_acl_arn  = aws_wafv2_web_acl.this.arn
}

# WAF log groups must be named aws-waf-logs-*.
resource "aws_cloudwatch_log_group" "waf" {
  name              = "aws-waf-logs-${var.name}"
  retention_in_days = var.log_retention_days
}

resource "aws_wafv2_web_acl_logging_configuration" "this" {
  resource_arn            = aws_wafv2_web_acl.this.arn
  log_destination_configs = [aws_cloudwatch_log_group.waf.arn]
  redacted_fields {
    single_header {
      name = "authorization"
    }
  }
  redacted_fields {
    single_header {
      name = "cookie"
    }
  }
}

output "web_acl_arn" {
  value = aws_wafv2_web_acl.this.arn
}
