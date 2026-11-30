# Secrets Manager entries per service (plan §5.7). Terraform creates each secret and the random
# keys it can make itself; values from outside (Razorpay keys, the Sentry DSN, service-client
# secrets) are written once by the bootstrap runbook and never pass through Terraform variables.

variable "name" {
  type = string
}

variable "kms_key_arn" {
  type = string
}

variable "services" {
  description = "Service name to the JSON keys its secret holds."
  type        = map(list(string))
}

variable "generated" {
  description = "Keys Terraform generates (32 random bytes, base64), per service."
  type        = map(list(string))
  default     = {}
}

variable "signing_keys" {
  description = "ECDSA P-256 keys (PKCS#8 PEM, base64) Terraform generates, per service."
  type        = map(list(string))
  default     = {}
}

resource "aws_secretsmanager_secret" "service" {
  for_each                = var.services
  name                    = "${var.name}/${each.key}"
  kms_key_id              = var.kms_key_arn
  recovery_window_in_days = 7
}

resource "random_bytes" "key" {
  for_each = toset(flatten([for svc, keys in var.generated : [for k in keys : "${svc}/${k}"]]))
  length   = 32
}

resource "tls_private_key" "signing" {
  for_each    = toset(flatten([for svc, keys in var.signing_keys : [for k in keys : "${svc}/${k}"]]))
  algorithm   = "ECDSA"
  ecdsa_curve = "P256"
}

# Seeds the generated keys once; ignore_changes keeps values the runbook adds later. Generated
# values live in Terraform state, which is encrypted in S3 with the shared KMS key.
resource "aws_secretsmanager_secret_version" "seed" {
  for_each  = toset(concat(keys(var.generated), keys(var.signing_keys)))
  secret_id = aws_secretsmanager_secret.service[each.key].id
  secret_string = jsonencode(merge(
    { for k in lookup(var.generated, each.key, []) : k => random_bytes.key["${each.key}/${k}"].base64 },
    { for k in lookup(var.signing_keys, each.key, []) : k => base64encode(tls_private_key.signing["${each.key}/${k}"].private_key_pem_pkcs8) },
  ))
  lifecycle {
    ignore_changes = [secret_string]
  }
}

output "secret_arns" {
  value = { for k, s in aws_secretsmanager_secret.service : k => s.arn }
}
