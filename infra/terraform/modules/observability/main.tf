# Dashboards and alarms (R0-13, ADR-0018). Every alarm goes to one SNS topic, which emails the
# alarm addresses and, when they are set, also posts to HTTPS endpoints (a paging tool or a chat
# relay) and texts phone numbers (FG-30). Signals: ALB p95 latency and 5xx per service, DLQ depth,
# the EMF metrics the services log (outbox lag, OTP failures, trial-balance failure, delivery
# failures), and the log lines of missed legal deadlines (takedown orders, breach notices).

variable "name" {
  type = string
}

variable "alarm_emails" {
  type = list(string)
}

variable "alarm_https_endpoints" {
  description = "HTTPS endpoints the alarm topic also posts to: a paging tool's SNS integration URL, or a relay that posts to a chat channel. Each must confirm the SNS subscription itself; a plain Slack or Teams incoming webhook cannot. The URL is a secret: pass it as TF_VAR_alarm_https_endpoints, never in a tfvars file. None by default."
  type        = list(string)
  default     = []
  sensitive   = true
  validation {
    condition     = alltrue([for url in var.alarm_https_endpoints : startswith(url, "https://")])
    error_message = "Each alarm endpoint must be an https:// URL."
  }
}

variable "alarm_sms_numbers" {
  description = "Phone numbers, in E.164 form (+91...), the alarm topic also texts. SMS to Indian numbers needs the account out of the SNS SMS sandbox and a DLT-registered sender and template. None by default."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for number in var.alarm_sms_numbers : can(regex("^\\+[1-9][0-9]{7,14}$", number))])
    error_message = "Each alarm SMS number must be in E.164 form, such as +919800000000."
  }
}

variable "log_groups" {
  description = "Service name to its log group, for the alarms on log lines. A service left out gets none."
  type        = map(string)
  default     = {}
}

variable "kms_key_arn" {
  type = string
}

variable "alb_arn_suffix" {
  type = string
}

variable "public_services" {
  description = "Service name to its ALB target group arn_suffix."
  type        = map(string)
}

variable "services" {
  description = "Every service, for outbox-lag alarms and dashboards."
  type        = list(string)
}

variable "dlq_names" {
  description = "Consumer to its DLQ name."
  type        = map(string)
}

variable "p95_latency_seconds" {
  type    = number
  default = 1.5
}

data "aws_region" "current" {}

resource "aws_sns_topic" "alarms" {
  name              = "${var.name}-alarms"
  kms_master_key_id = var.kms_key_arn
}

resource "aws_sns_topic_subscription" "email" {
  for_each  = toset(var.alarm_emails)
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = each.value
}

# A paging tool or a chat relay. The count is the list's length only, so the URLs stay secret.
resource "aws_sns_topic_subscription" "https" {
  count                  = nonsensitive(length(var.alarm_https_endpoints))
  topic_arn              = aws_sns_topic.alarms.arn
  protocol               = "https"
  endpoint               = var.alarm_https_endpoints[count.index]
  endpoint_auto_confirms = true
}

resource "aws_sns_topic_subscription" "sms" {
  for_each  = toset(var.alarm_sms_numbers)
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "sms"
  endpoint  = each.value
}

locals {
  actions = [aws_sns_topic.alarms.arn]

  # Legal deadlines a module logs when it misses one, matched by the line's exact words: a change
  # to a line's words in the code needs the same change here. Each module logs a miss once, so
  # one line is enough to alarm.
  log_alarms = {
    takedown-breached = {
      service     = "core-api"
      message     = "takedown order breached its deadline"
      metric      = "TakedownBreached"
      description = "A takedown order was still open at its deadline: 36 hours for a court or government order, 24 for an intimate-image or impersonation complaint (FG-02). docs/runbooks/takedown-orders.md"
    }
    breach-notice-overdue = {
      service     = "core-api"
      message     = "personal-data breach notice overdue"
      metric      = "BreachNoticeOverdue"
      description = "A personal-data breach's notice (the Board's intimation or report, or the people's notice) is past its deadline and not recorded (FG-07). docs/runbooks/personal-data-breach.md"
    }
  }
  log_alarms_on = { for key, alarm in local.log_alarms : key => alarm if contains(keys(var.log_groups), alarm.service) }
}

resource "aws_cloudwatch_metric_alarm" "p95" {
  for_each            = var.public_services
  alarm_name          = "${var.name}-${each.key}-p95-latency"
  alarm_description   = "p95 response time above ${var.p95_latency_seconds}s for 10 minutes."
  namespace           = "AWS/ApplicationELB"
  metric_name         = "TargetResponseTime"
  extended_statistic  = "p95"
  period              = 300
  evaluation_periods  = 2
  threshold           = var.p95_latency_seconds
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  dimensions          = { LoadBalancer = var.alb_arn_suffix, TargetGroup = each.value }
  alarm_actions       = local.actions
  ok_actions          = local.actions
}

resource "aws_cloudwatch_metric_alarm" "errors_5xx" {
  for_each            = var.public_services
  alarm_name          = "${var.name}-${each.key}-5xx-rate"
  alarm_description   = "More than 2% of requests answered 5xx over 10 minutes."
  evaluation_periods  = 2
  threshold           = 2
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.actions
  ok_actions          = local.actions
  metric_query {
    id          = "rate"
    expression  = "100 * errors / MAX([errors, requests])"
    label       = "5xx %"
    return_data = true
  }
  metric_query {
    id = "errors"
    metric {
      namespace   = "AWS/ApplicationELB"
      metric_name = "HTTPCode_Target_5XX_Count"
      period      = 300
      stat        = "Sum"
      dimensions  = { LoadBalancer = var.alb_arn_suffix, TargetGroup = each.value }
    }
  }
  metric_query {
    id = "requests"
    metric {
      namespace   = "AWS/ApplicationELB"
      metric_name = "RequestCount"
      period      = 300
      stat        = "Sum"
      dimensions  = { LoadBalancer = var.alb_arn_suffix, TargetGroup = each.value }
    }
  }
}

# A single message in a DLQ needs a person: alarm within 5 minutes (R0-13 Verify).
resource "aws_cloudwatch_metric_alarm" "dlq" {
  for_each            = var.dlq_names
  alarm_name          = "${var.name}-${each.key}-dlq"
  alarm_description   = "Messages in ${each.value}: an event could not be processed."
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  dimensions          = { QueueName = each.value }
  alarm_actions       = local.actions
  ok_actions          = local.actions
}

resource "aws_cloudwatch_metric_alarm" "outbox_lag" {
  for_each            = toset(var.services)
  alarm_name          = "${var.name}-${each.key}-outbox-lag"
  alarm_description   = "Events waiting more than 5 minutes to leave ${each.key}'s outbox."
  namespace           = "platform/outbox"
  metric_name         = "OutboxLagSeconds"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 5
  threshold           = 300
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  dimensions          = { service = each.key }
  alarm_actions       = local.actions
  ok_actions          = local.actions
}

# Spike: well above the usual rate of wrong codes, which suggests guessing at scale.
resource "aws_cloudwatch_metric_alarm" "otp_failures" {
  alarm_name          = "${var.name}-otp-failure-spike"
  alarm_description   = "OTP verification failures far above their usual band."
  evaluation_periods  = 3
  comparison_operator = "GreaterThanUpperThreshold"
  threshold_metric_id = "band"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.actions
  metric_query {
    id          = "failures"
    return_data = true
    metric {
      namespace   = "platform/identity"
      metric_name = "OtpVerifyFailed"
      period      = 300
      stat        = "Sum"
    }
  }
  metric_query {
    id          = "band"
    expression  = "ANOMALY_DETECTION_BAND(failures, 4)"
    label       = "expected"
    return_data = true
  }
}

resource "aws_cloudwatch_metric_alarm" "trial_balance" {
  alarm_name          = "${var.name}-trial-balance"
  alarm_description   = "The ledger's postings do not sum to zero (I1/I7). Stop releases and investigate."
  namespace           = "platform/payments"
  metric_name         = "TrialBalanceFailed"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.actions
}

resource "aws_cloudwatch_metric_alarm" "delivery_failed" {
  alarm_name          = "${var.name}-notification-delivery-failed"
  alarm_description   = "A notification failed on every retry (ADR-0013)."
  namespace           = "platform/comms"
  metric_name         = "DeliveryFailed"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.actions
}

# The services log JSON (pino), so the filter reads the line's `msg`.
resource "aws_cloudwatch_log_metric_filter" "deadline" {
  for_each       = local.log_alarms_on
  name           = "${var.name}-${each.key}"
  log_group_name = var.log_groups[each.value.service]
  pattern        = "{ $.msg = \"${each.value.message}\" }"
  metric_transformation {
    name      = each.value.metric
    namespace = "platform/${each.value.service}"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "deadline" {
  for_each            = local.log_alarms_on
  alarm_name          = "${var.name}-${each.key}"
  alarm_description   = each.value.description
  namespace           = "platform/${each.value.service}"
  metric_name         = each.value.metric
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.actions
  depends_on          = [aws_cloudwatch_log_metric_filter.deadline]
}

resource "aws_cloudwatch_dashboard" "service" {
  for_each       = toset(var.services)
  dashboard_name = "${var.name}-${each.key}"
  dashboard_body = jsonencode({
    # The ALB widgets exist only for public services; JSON keeps both branches one type.
    widgets = concat(
      jsondecode(contains(keys(var.public_services), each.key) ? jsonencode([
        {
          type = "metric", x = 0, y = 0, width = 12, height = 6
          properties = {
            title  = "Latency p50 / p95 / p99"
            region = data.aws_region.current.region
            stat   = "p95"
            metrics = [
              ["AWS/ApplicationELB", "TargetResponseTime", "LoadBalancer", var.alb_arn_suffix, "TargetGroup", var.public_services[each.key], { stat = "p50" }],
              ["...", { stat = "p95" }],
              ["...", { stat = "p99" }],
            ]
          }
        },
        {
          type = "metric", x = 12, y = 0, width = 12, height = 6
          properties = {
            title  = "Requests and 5xx"
            region = data.aws_region.current.region
            stat   = "Sum"
            metrics = [
              ["AWS/ApplicationELB", "RequestCount", "LoadBalancer", var.alb_arn_suffix, "TargetGroup", var.public_services[each.key]],
              [".", "HTTPCode_Target_5XX_Count", ".", ".", ".", "."],
            ]
          }
        },
      ]) : "[]"),
      [
        {
          type = "metric", x = 0, y = 6, width = 12, height = 6
          properties = {
            title   = "CPU and memory"
            region  = data.aws_region.current.region
            stat    = "Average"
            metrics = [["AWS/ECS", "CPUUtilization", "ServiceName", each.key, "ClusterName", var.name], [".", "MemoryUtilization", ".", ".", ".", "."]]
          }
        },
        {
          type = "metric", x = 12, y = 6, width = 12, height = 6
          properties = {
            title   = "Outbox lag (seconds)"
            region  = data.aws_region.current.region
            stat    = "Maximum"
            metrics = [["platform/outbox", "OutboxLagSeconds", "service", each.key]]
          }
        },
      ],
    )
  })
}

output "alarm_topic_arn" {
  value = aws_sns_topic.alarms.arn
}
