# SES for one environment (plan R0-07, R0-11): the sending domain with DKIM, SPF and DMARC, a
# configuration set that publishes bounces, complaints and deliveries to SNS, and the HTTPS
# subscription to Communications' webhook (ADR-0013). Production access is requested by the
# bootstrap runbook; until granted, staging sends only to verified test inboxes.

variable "name" {
  type = string
}

variable "domain" {
  description = "Sending domain, e.g. brand.example."
  type        = string
}

variable "mail_from_subdomain" {
  type    = string
  default = "mail"
}

variable "zone_id" {
  type = string
}

variable "kms_key_arn" {
  type = string
}

variable "webhook_url" {
  description = "Communications' SES webhook, e.g. https://comms.api.staging.brand.example/v1/webhooks/ses."
  type        = string
}

variable "test_inboxes" {
  description = "Addresses verified for sandbox sending (smoke suite)."
  type        = list(string)
  default     = []
}

data "aws_region" "current" {}

resource "aws_sesv2_email_identity" "domain" {
  email_identity = var.domain
  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }
}

resource "aws_route53_record" "dkim" {
  count   = 3
  zone_id = var.zone_id
  name    = "${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.domain}"
  type    = "CNAME"
  ttl     = 1800
  records = ["${aws_sesv2_email_identity.domain.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}

resource "aws_sesv2_email_identity_mail_from_attributes" "this" {
  email_identity         = aws_sesv2_email_identity.domain.email_identity
  mail_from_domain       = "${var.mail_from_subdomain}.${var.domain}"
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"
}

resource "aws_route53_record" "mail_from_mx" {
  zone_id = var.zone_id
  name    = "${var.mail_from_subdomain}.${var.domain}"
  type    = "MX"
  ttl     = 1800
  records = ["10 feedback-smtp.${data.aws_region.current.region}.amazonses.com"]
}

resource "aws_route53_record" "mail_from_spf" {
  zone_id = var.zone_id
  name    = "${var.mail_from_subdomain}.${var.domain}"
  type    = "TXT"
  ttl     = 1800
  records = ["v=spf1 include:amazonses.com -all"]
}

resource "aws_route53_record" "dmarc" {
  zone_id = var.zone_id
  name    = "_dmarc.${var.domain}"
  type    = "TXT"
  ttl     = 1800
  records = ["v=DMARC1; p=quarantine; rua=mailto:dmarc@${var.domain}; adkim=s; aspf=s"]
}

resource "aws_sesv2_email_identity" "test_inbox" {
  for_each       = toset(var.test_inboxes)
  email_identity = each.value
}

resource "aws_sns_topic" "events" {
  name              = "${var.name}-ses-events"
  kms_master_key_id = var.kms_key_arn
}

resource "aws_sns_topic_policy" "events" {
  arn = aws_sns_topic.events.arn
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ses.amazonaws.com" }
      Action    = "sns:Publish"
      Resource  = aws_sns_topic.events.arn
    }]
  })
}

resource "aws_sesv2_configuration_set" "this" {
  configuration_set_name = var.name
  reputation_options {
    reputation_metrics_enabled = true
  }
  delivery_options {
    tls_policy = "REQUIRE"
  }
  suppression_options {
    suppressed_reasons = ["BOUNCE", "COMPLAINT"]
  }
}

resource "aws_sesv2_configuration_set_event_destination" "sns" {
  configuration_set_name = aws_sesv2_configuration_set.this.configuration_set_name
  event_destination_name = "comms-webhook"
  event_destination {
    enabled              = true
    matching_event_types = ["BOUNCE", "COMPLAINT", "DELIVERY"]
    sns_destination {
      topic_arn = aws_sns_topic.events.arn
    }
  }
}

# Communications confirms the subscription itself after checking the SNS signature.
resource "aws_sns_topic_subscription" "webhook" {
  topic_arn              = aws_sns_topic.events.arn
  protocol               = "https"
  endpoint               = var.webhook_url
  endpoint_auto_confirms = false
  raw_message_delivery   = false
}

output "configuration_set" {
  value = aws_sesv2_configuration_set.this.configuration_set_name
}

output "events_topic_arn" {
  value = aws_sns_topic.events.arn
}

output "identity_arn" {
  value = aws_sesv2_email_identity.domain.arn
}
