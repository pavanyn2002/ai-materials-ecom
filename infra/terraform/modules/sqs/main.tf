# One queue per consumer with its own dead-letter queue (decision S5, plan §5.5). Producers fan
# out to these queues by event-type prefix (EVENT_ROUTES); the DLQ depth alarm lives in the
# observability module.

variable "name" {
  type = string
}

variable "kms_key_arn" {
  type = string
}

variable "queues" {
  description = "Consumer queue names, e.g. comms-events, analytics-events."
  type        = list(string)
}

variable "max_receive_count" {
  description = "Failed receives before a message moves to the DLQ."
  type        = number
  default     = 5
}

resource "aws_sqs_queue" "dlq" {
  for_each                          = toset(var.queues)
  name                              = "${var.name}-${each.value}-dlq"
  message_retention_seconds         = 1209600 # 14 days to investigate
  kms_master_key_id                 = var.kms_key_arn
  kms_data_key_reuse_period_seconds = 300
}

resource "aws_sqs_queue" "this" {
  for_each                          = toset(var.queues)
  name                              = "${var.name}-${each.value}"
  visibility_timeout_seconds        = 60
  message_retention_seconds         = 345600 # 4 days
  receive_wait_time_seconds         = 10
  kms_master_key_id                 = var.kms_key_arn
  kms_data_key_reuse_period_seconds = 300
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq[each.value].arn
    maxReceiveCount     = var.max_receive_count
  })
}

resource "aws_sqs_queue_redrive_allow_policy" "dlq" {
  for_each  = toset(var.queues)
  queue_url = aws_sqs_queue.dlq[each.value].id
  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.this[each.value].arn]
  })
}

output "queue_urls" {
  value = { for k, q in aws_sqs_queue.this : k => q.url }
}

output "queue_arns" {
  value = { for k, q in aws_sqs_queue.this : k => q.arn }
}

output "dlq_names" {
  value = { for k, q in aws_sqs_queue.dlq : k => q.name }
}
