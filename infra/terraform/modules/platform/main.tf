# One whole environment (staging or prod): network, data stores, queues, buckets, mail, edge,
# the six deployables and their alarms. Environments differ only in the variables below.

variable "environment" {
  description = "staging or prod"
  type        = string
}

variable "domain" {
  description = "The environment's DNS zone, e.g. staging.brand.example (prod: brand.example)."
  type        = string
}

variable "zone_id" {
  type = string
}

variable "mail_domain" {
  description = "Domain mail is sent from (the brand's email.fromAddress domain)."
  type        = string
}

variable "image_registry" {
  description = "ECR registry in the shared account, e.g. 123456789012.dkr.ecr.ap-south-1.amazonaws.com/brand"
  type        = string
}

variable "image_tag" {
  description = "Initial image tag; CI deploys new task definitions after that (R0-12)."
  type        = string
  default     = "bootstrap"
}

variable "alarm_emails" {
  type = list(string)
}

variable "alarm_https_endpoints" {
  description = "HTTPS endpoints the alarm topic also posts to (a paging tool or a chat relay); secret. See the observability module."
  type        = list(string)
  default     = []
  sensitive   = true
}

variable "alarm_sms_numbers" {
  description = "Phone numbers (E.164) the alarm topic also texts. See the observability module."
  type        = list(string)
  default     = []
}

variable "finance_alert_emails" {
  type = list(string)
}

variable "staff_email_domains" {
  type = list(string)
}

# The deployment mode (docs/design/platform-mode.md, TV-01): `saas`, a marketplace for many
# businesses, or `company`, one construction company owning the deployment. Every service reads
# the same PLATFORM_MODE once at start; changing it is a redeploy, and it deletes nothing.
variable "platform_mode" {
  type    = string
  default = "saas"
  validation {
    condition     = contains(["saas", "company"], var.platform_mode)
    error_message = "platform_mode must be saas or company."
  }
}

# The edition (docs/design/editions.md E1): `combined`, the whole platform, or one product,
# `materials` or `projects`. Every service reads the same PLATFORM_EDITION once at start, beside
# PLATFORM_MODE; changing it is a redeploy, and it deletes nothing (E2).
variable "platform_edition" {
  type    = string
  default = "materials"
  validation {
    condition     = contains(["combined", "materials", "projects"], var.platform_edition)
    error_message = "platform_edition must be combined, materials or projects."
  }
}

variable "ses_test_inboxes" {
  type    = list(string)
  default = []
}

variable "nat_per_az" {
  type    = bool
  default = false
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "db_multi_az" {
  type    = bool
  default = false
}

variable "redis_replicas" {
  type    = number
  default = 0
}

variable "desired_count" {
  type    = number
  default = 1
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

variable "payments_provider" {
  description = "razorpay, or mock on staging until Razorpay test keys exist (ADR-0021)."
  type        = string
  default     = "razorpay"
  validation {
    condition     = var.payments_provider == "razorpay" || (var.payments_provider == "mock" && var.environment == "staging")
    error_message = "Only staging may run the mock aggregator; production always uses Razorpay."
  }
}

variable "test_hooks" {
  description = "Staging only: the smoke suite's secret, Identity's test sign-in hooks (R0-16) and core-api's fixed-clock hook (R3-39)."
  type        = bool
  default     = false
}

locals {
  name     = "brand-${var.environment}"
  api_host = "api.${var.domain}"
  ops_host = "ops.${var.domain}"
  public = {
    identity = "identity.${local.api_host}"
    payments = "payments.${local.api_host}"
    comms    = "comms.${local.api_host}"
  }
  ports    = { identity = 4001, "core-api" = 4002, comms = 4003, payments = 4004, workers = 4005, ops = 3003 }
  internal = { for svc, port in local.ports : svc => "http://${svc}:${port}" }
  services = keys(local.ports)

  # What each service's secret holds. Generated keys are made here; the rest are filled by the
  # bootstrap runbook (DATABASE_URL after the database roles exist, client secrets from Identity,
  # Razorpay and Sentry from their consoles).
  secret_keys = {
    identity = ["DATABASE_URL", "IDENTITY_HMAC_KEY", "IDENTITY_DATA_KEY", "IDENTITY_SIGNING_KEY", "STAFF_SSO_CLIENT_ID", "STAFF_SSO_CLIENT_SECRET", "SENTRY_DSN"]
    payments = concat(
      ["DATABASE_URL", "PAYMENTS_CLIENT_ID", "PAYMENTS_CLIENT_SECRET", "SENTRY_DSN"],
      var.payments_provider == "razorpay" ? ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"] : ["MOCK_WEBHOOK_SECRET"],
    )
    comms      = ["DATABASE_URL", "COMMS_CLIENT_ID", "COMMS_CLIENT_SECRET", "COMMS_HMAC_KEY", "SENTRY_DSN"]
    "core-api" = ["DATABASE_URL", "CORE_API_CLIENT_ID", "CORE_API_CLIENT_SECRET", "SENTRY_DSN"]
    workers    = ["WORKERS_CLIENT_ID", "WORKERS_CLIENT_SECRET", "SENTRY_DSN"]
    ops        = ["SENTRY_DSN"]
  }

  # The staging smoke suite's secret (R0-16): its service client, Identity's test hooks, and the
  # SES test inbox. Written by the tools task and the bootstrap runbook; read by the deploy role.
  identity_test_keys = ["OTP_TEST_CONTACTS", "OTP_TEST_CODE", "STAFF_TEST_EMAIL", "STAFF_TEST_SECRET"]
  smoke_keys         = concat(["SMOKE_CLIENT_ID", "SMOKE_CLIENT_SECRET", "SES_TEST_INBOX"], local.identity_test_keys)
}

data "aws_region" "current" {}

data "aws_caller_identity" "current" {}

module "kms" {
  source = "../kms"
  name   = local.name
}

module "network" {
  source     = "../network"
  name       = local.name
  cidr       = var.vpc_cidr
  nat_per_az = var.nat_per_az
}

module "buckets" {
  source        = "../s3-cdn"
  name          = local.name
  kms_key_arn   = module.kms.key_arn
  assets_domain = "assets.${var.domain}"
  zone_id       = var.zone_id
  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }
}

module "cluster" {
  source              = "../ecs-cluster"
  name                = local.name
  vpc_id              = module.network.vpc_id
  vpc_cidr            = module.network.vpc_cidr
  public_subnet_ids   = module.network.public_subnet_ids
  zone_id             = var.zone_id
  certificate_domains = ["*.${local.api_host}", local.ops_host]
  log_bucket          = module.buckets.bucket_names["logs"]
}

module "database" {
  source                    = "../rds"
  name                      = local.name
  vpc_id                    = module.network.vpc_id
  subnet_ids                = module.network.isolated_subnet_ids
  client_security_group_ids = [module.cluster.tasks_security_group_id]
  kms_key_arn               = module.kms.key_arn
  instance_class            = var.db_instance_class
  multi_az                  = var.db_multi_az
  deletion_protection       = true
  service_roles             = ["identity_rw", "payments_rw", "comms_rw", "core_api_rw"]
}

module "redis" {
  source                    = "../redis"
  name                      = local.name
  vpc_id                    = module.network.vpc_id
  subnet_ids                = module.network.isolated_subnet_ids
  client_security_group_ids = [module.cluster.tasks_security_group_id]
  kms_key_arn               = module.kms.key_arn
  replicas                  = var.redis_replicas
}

module "queues" {
  source      = "../sqs"
  name        = local.name
  kms_key_arn = module.kms.key_arn
  queues      = ["comms-events", "analytics-events", "core-api-events"]
}

# Reserved for cross-account consumers in R1; R0 producers fan out to SQS directly (ADR-0019).
resource "aws_cloudwatch_event_bus" "events" {
  name = local.name
}

module "secrets" {
  source      = "../secrets"
  name        = local.name
  kms_key_arn = module.kms.key_arn
  services    = merge(local.secret_keys, var.test_hooks ? { smoke = local.smoke_keys } : {})
  generated = merge({
    identity = ["IDENTITY_HMAC_KEY", "IDENTITY_DATA_KEY"]
    comms    = ["COMMS_HMAC_KEY"]
    },
    var.test_hooks ? { smoke = ["STAFF_TEST_SECRET"] } : {},
    var.payments_provider == "mock" ? { payments = ["MOCK_WEBHOOK_SECRET"] } : {},
  )
  signing_keys = { identity = ["IDENTITY_SIGNING_KEY"] }
}

module "mail" {
  source       = "../ses"
  name         = local.name
  domain       = var.mail_domain
  zone_id      = var.zone_id
  kms_key_arn  = module.kms.key_arn
  webhook_url  = "https://${local.public.comms}/v1/webhooks/ses"
  test_inboxes = var.ses_test_inboxes
}

module "analytics" {
  source          = "../analytics"
  name            = local.name
  lake_bucket     = module.buckets.bucket_names["lake"]
  lake_bucket_arn = module.buckets.bucket_arns["lake"]
  kms_key_arn     = module.kms.key_arn
}

module "waf" {
  source  = "../waf"
  name    = local.name
  alb_arn = module.cluster.alb_arn
}

locals {
  queue = module.queues.queue_urls
  # Each producer's event routes: the queue every event-name prefix fans out to, an event going to
  # every route it matches. The same routes as the local stack's (scripts/event-routes.ts, which
  # holds why each exists); packages/outbox/test/routes-match.test.ts fails when they differ. A
  # local route to a queue AWS does not have yet (media-jobs, search-events) comes with that queue.
  routes = {
    # Consent follows to Comms (marketing, compliance.md K5) and core-api (personalisation, style-quiz.md ST3);
    # membership changes take removed or demoted members off their sites (pro-team.md T5); a session
    # that ends takes its devices' push subscriptions with it (pwa.md A4).
    identity = [
      { prefix = "identity.", queue = "analytics-events" },
      { prefix = "identity.consent.", queue = "comms-events" },
      { prefix = "identity.session.", queue = "comms-events" },
      { prefix = "identity.consent.", queue = "core-api-events" },
      { prefix = "identity.membership.", queue = "core-api-events" },
    ]
    # Holds, intents and failed refunds move milestones, quick jobs, orders and installations
    # (milestones.md §7, quick-jobs.md §6); an AMC plan is paid by its intent's capture
    # (amc-plans.md §3).
    payments = [
      { prefix = "payments.", queue = "comms-events" },
      { prefix = "payments.", queue = "analytics-events" },
      { prefix = "payments.hold.", queue = "core-api-events" },
      { prefix = "payments.intent.", queue = "core-api-events" },
      { prefix = "payments.refund.failed.", queue = "core-api-events" },
      { prefix = "payments.payment.captured.", queue = "core-api-events" },
      # Payouts settled or failed reach sellers' webhooks (seller-api.md §5.1).
      { prefix = "payments.payout.", queue = "core-api-events" },
      # The Pro subscription's charges move a vendor's plan (pro-subscription.md §5).
      { prefix = "payments.subscription.", queue = "core-api-events" },
    ]
    # Conversations reach the CRM (R1-40); project thread messages notify their participants
    # through Comms' own notifier.
    comms = [
      { prefix = "comms.conversation.", queue = "core-api-events" },
      { prefix = "comms.thread.", queue = "comms-events" },
      # A buyer's notice that could not be delivered shows on its order exception
      # (supplier-fulfilment.md F9).
      { prefix = "comms.delivery.failed.", queue = "core-api-events" },
      { prefix = "comms.", queue = "analytics-events" },
    ]
    # Projects, bookings, the CRM, the network, orders and tickets reach their people through Comms;
    # a referral rewarded is told to both parties (growth.md §5, R2-67); Finance hears in March of
    # the year's statutory settings due (configuration.md §10 S5, R2-76); the warranty wallet's
    # messages reach customers (warranties.md §6, R2-40).
    "core-api" = [
      { prefix = "templates.", queue = "comms-events" },
      { prefix = "scheduling.", queue = "comms-events" },
      { prefix = "crm.", queue = "comms-events" },
      { prefix = "projects.", queue = "comms-events" },
      { prefix = "network.", queue = "comms-events" },
      { prefix = "commerce.", queue = "comms-events" },
      { prefix = "support.", queue = "comms-events" },
      { prefix = "growth.referral.rewarded.", queue = "comms-events" },
      { prefix = "config.rules.", queue = "comms-events" },
      { prefix = "aftersales.", queue = "comms-events" },
      # Rentals', design's and labour's handoffs (docs/design/handoff-notifications.md, FG-10).
      { prefix = "rentals.", queue = "comms-events" },
      { prefix = "design.", queue = "comms-events" },
      { prefix = "labour.", queue = "comms-events" },
      # Shipments move marketplace orders (marketplace-orders.md §5); an installation follows its
      # goods order (installation.md §5); the other moves become sellers' webhooks (seller-api.md
      # §5.1). Only these moves: core-api consumes no other seller order event.
      { prefix = "logistics.shipment.", queue = "core-api-events" },
      { prefix = "commerce.seller_order.delivered.", queue = "core-api-events" },
      { prefix = "commerce.seller_order.cancelled.", queue = "core-api-events" },
      { prefix = "commerce.seller_order.paid.", queue = "core-api-events" },
      { prefix = "commerce.seller_order.accepted.", queue = "core-api-events" },
      { prefix = "commerce.seller_order.dispatched.", queue = "core-api-events" },
      { prefix = "commerce.seller_order.return_requested.", queue = "core-api-events" },
      { prefix = "commerce.seller_order.refund_started.", queue = "core-api-events" },
      { prefix = "commerce.seller_order.released.", queue = "core-api-events" },
      # A project's inspection, quote, contract or end moves its CRM lead (crm.md L8, TP-14).
      { prefix = "projects.", queue = "core-api-events" },
      # The KPIs' events: leads, projects, quick jobs, orders, tickets, AMC renewals and POS
      # adoption (kpis.md §1.1, R2-69).
      { prefix = "crm.", queue = "analytics-events" },
      { prefix = "projects.", queue = "analytics-events" },
      { prefix = "commerce.", queue = "analytics-events" },
      { prefix = "support.", queue = "analytics-events" },
      { prefix = "aftersales.", queue = "analytics-events" },
      { prefix = "pos.", queue = "analytics-events" },
    ]
  }
  # The `EVENT_ROUTES` setting each producer reads.
  event_routes = {
    for svc, svc_routes in local.routes : svc => jsonencode([
      for route in svc_routes : { prefix = route.prefix, queueUrl = local.queue[route.queue] }
    ])
  }
  common_env = {
    NODE_ENV         = "production"
    APP_ENV          = var.environment == "prod" ? "production" : var.environment
    PLATFORM_MODE    = var.platform_mode
    PLATFORM_EDITION = var.platform_edition
  }

  env = {
    identity = merge(local.common_env, {
      OTP_SENDER             = "comms"
      COMMS_URL              = local.internal.comms
      CORE_API_URL           = local.internal["core-api"]
      STAFF_SSO_ISSUER       = "https://accounts.google.com"
      STAFF_SSO_REDIRECT_URI = "https://${local.public.identity}/v1/auth/staff/callback"
      STAFF_SSO_RETURN_URLS  = "https://${local.ops_host}/auth/callback"
      STAFF_EMAIL_DOMAINS    = join(",", var.staff_email_domains)
      STAFF_SSO_REQUIRE_MFA  = "true"
      EVENT_ROUTES           = local.event_routes.identity
    })
    payments = merge(local.common_env, {
      IDENTITY_URL      = local.internal.identity
      PAYMENTS_PROVIDER = var.payments_provider
      EVENT_ROUTES      = local.event_routes.payments
    })
    comms = merge(local.common_env, {
      IDENTITY_URL          = local.internal.identity
      CORE_API_URL          = local.internal["core-api"]
      EMAIL_PROVIDER        = "ses"
      MAIL_DOMAIN           = var.mail_domain
      SES_CONFIGURATION_SET = module.mail.configuration_set
      SES_EVENTS_TOPIC_ARN  = module.mail.events_topic_arn
      FINANCE_ALERT_EMAILS  = join(",", var.finance_alert_emails)
      EVENTS_QUEUE_URL      = local.queue["comms-events"]
      EVENT_ROUTES          = local.event_routes.comms
    })
    "core-api" = merge(local.common_env, {
      IDENTITY_URL     = local.internal.identity
      EVENTS_QUEUE_URL = local.queue["core-api-events"]
      EVENT_ROUTES     = local.event_routes["core-api"]
      # Staging as the sandbox (adaptability.md §10.4): the fixed-clock hook; core-api refuses it elsewhere.
    }, var.test_hooks ? { STAGING_CLOCK_HOOK = "true" } : {})
    workers = merge(local.common_env, {
      IDENTITY_URL        = local.internal.identity
      ANALYTICS_SINK      = "firehose"
      FIREHOSE_STREAM     = module.analytics.firehose_stream
      ANALYTICS_QUEUE_URL = local.queue["analytics-events"]
    })
    ops = merge(local.common_env, {
      IDENTITY_URL        = local.internal.identity
      IDENTITY_PUBLIC_URL = "https://${local.public.identity}"
      PAYMENTS_URL        = local.internal.payments
      OPS_URL             = "https://${local.ops_host}"
    })
  }

  sqs_send = { for name, arn in module.queues.queue_arns : name => { Effect = "Allow", Action = ["sqs:SendMessage"], Resource = arn } }
  kms_use  = { Effect = "Allow", Action = ["kms:Decrypt", "kms:GenerateDataKey"], Resource = module.kms.key_arn }
  # A producer may send to exactly the queues its routes name: a send refused for one route fails
  # the whole event, and the outbox retries it for ever.
  route_sends = {
    for svc, svc_routes in local.routes : svc => [for name in distinct([for route in svc_routes : route.queue]) : local.sqs_send[name]]
  }
  # Provider instances' credentials by name (docs/design/adaptability.md §8, D-ADAPT-14): a service
  # reads only its own kinds' secrets, `<APP_ENV>/providers/<kind>/<instance>`, which the owner
  # puts; no redeploy when one is added or rotated. The aggregator, the escrow bank and Comms'
  # senders since R3-33.
  provider_kinds = {
    payments   = ["payments", "escrow_bank", "einvoice"]
    comms      = ["email", "sms", "whatsapp", "push"]
    "core-api" = ["esign", "lender", "logistics", "verification", "gst_lookup", "video", "lead_ads", "call", "transcription", "ai"]
  }
  provider_secrets = {
    for svc, kinds in local.provider_kinds : svc => {
      Effect = "Allow"
      Action = ["secretsmanager:GetSecretValue"]
      Resource = [
        for kind in kinds :
        "arn:aws:secretsmanager:${data.aws_region.current.region}:${data.aws_caller_identity.current.account_id}:secret:${local.common_env.APP_ENV}/providers/${kind}/*"
      ]
    }
  }
  policies = {
    identity = concat(local.route_sends.identity, [local.kms_use])
    payments = concat(local.route_sends.payments, [local.kms_use, local.provider_secrets["payments"]])
    comms = concat(local.route_sends.comms, [
      local.kms_use, local.provider_secrets["comms"],
      { Effect = "Allow", Action = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes", "sqs:ChangeMessageVisibility"], Resource = module.queues.queue_arns["comms-events"] },
      # Any sender at the mail domain: `brand.email.from_address` is a setting (two people, R2-75), and Comms refuses one outside the domain.
      { Effect = "Allow", Action = ["ses:SendEmail"], Resource = "*", Condition = { StringLike = { "ses:FromAddress" = "*@${var.mail_domain}" } } },
    ])
    "core-api" = concat(local.route_sends["core-api"], [
      local.kms_use, local.provider_secrets["core-api"],
      { Effect = "Allow", Action = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes", "sqs:ChangeMessageVisibility"], Resource = module.queues.queue_arns["core-api-events"] },
    ])
    workers = [
      local.kms_use,
      { Effect = "Allow", Action = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes", "sqs:ChangeMessageVisibility"], Resource = module.queues.queue_arns["analytics-events"] },
      { Effect = "Allow", Action = ["firehose:PutRecordBatch"], Resource = module.analytics.firehose_arn },
    ]
    ops = []
  }
  sizes = {
    identity   = { cpu = 512, memory = 1024 }
    payments   = { cpu = 512, memory = 1024 }
    comms      = { cpu = 512, memory = 1024 }
    "core-api" = { cpu = 256, memory = 512 }
    workers    = { cpu = 256, memory = 512 }
    ops        = { cpu = 512, memory = 1024 }
  }
  public_hosts = merge(local.public, { ops = local.ops_host })
  priorities   = { identity = 10, payments = 20, comms = 30, ops = 40 }
}

module "service" {
  source            = "../ecs-service"
  for_each          = toset(local.services)
  name              = each.key
  environment       = var.environment
  cluster_arn       = module.cluster.cluster_arn
  namespace_arn     = module.cluster.namespace_arn
  image             = "${var.image_registry}/${each.key}:${var.image_tag}"
  port              = local.ports[each.key]
  cpu               = local.sizes[each.key].cpu
  memory            = local.sizes[each.key].memory
  desired_count     = var.desired_count
  subnet_ids        = module.network.private_subnet_ids
  security_group_id = module.cluster.tasks_security_group_id
  vpc_id            = module.network.vpc_id
  kms_key_arn       = module.kms.key_arn

  environment_variables = local.env[each.key]
  secrets = merge(
    { for key in local.secret_keys[each.key] : key => "${module.secrets.secret_arns[each.key]}:${key}::" },
    # Staging: Identity reads its test hooks from the smoke secret, the suite's single source.
    var.test_hooks && each.key == "identity" ? {
      for key in local.identity_test_keys : key => "${lookup(module.secrets.secret_arns, "smoke", "")}:${key}::"
    } : {},
  )
  secret_arns = concat(
    [module.secrets.secret_arns[each.key]],
    var.test_hooks && each.key == "identity" ? [lookup(module.secrets.secret_arns, "smoke", "")] : [],
  )
  task_policy_json = length(local.policies[each.key]) == 0 ? null : jsonencode({
    Version   = "2012-10-17"
    Statement = local.policies[each.key]
  })

  public_host       = lookup(local.public_hosts, each.key, null)
  listener_arn      = contains(keys(local.public_hosts), each.key) ? module.cluster.listener_arn : null
  listener_priority = lookup(local.priorities, each.key, 100)
  health_path       = each.key == "ops" ? "/login" : "/v1/health"
}

resource "aws_route53_record" "public" {
  for_each = local.public_hosts
  zone_id  = var.zone_id
  name     = each.value
  type     = "A"
  alias {
    name                   = module.cluster.alb_dns_name
    zone_id                = module.cluster.alb_zone_id
    evaluate_target_health = true
  }
}

module "observability" {
  source         = "../observability"
  name           = local.name
  alarm_emails   = var.alarm_emails
  kms_key_arn    = module.kms.key_arn
  alb_arn_suffix = module.cluster.alb_arn_suffix
  public_services = {
    for svc in keys(local.public_hosts) : svc => module.service[svc].target_group_arn_suffix
  }
  services  = local.services
  dlq_names = module.queues.dlq_names

  # FG-30: the log-line alarms read the services' log groups; the other ways to reach a person are
  # none unless the environment sets them.
  log_groups            = { for svc, s in module.service : svc => s.log_group }
  alarm_https_endpoints = var.alarm_https_endpoints
  alarm_sms_numbers     = var.alarm_sms_numbers
}

output "cluster_name" {
  value = module.cluster.cluster_name
}

output "public_urls" {
  value = { for k, h in local.public_hosts : k => "https://${h}" }
}

output "db_proxy_endpoint" {
  value = module.database.proxy_endpoint
}

output "db_master_secret_arn" {
  value = module.database.master_secret_arn
}

output "secret_arns" {
  value = module.secrets.secret_arns
}

output "task_families" {
  value = { for k, s in module.service : k => s.task_definition_family }
}

# Both include the tools task, so the deploy role can register its new revisions (R0-12).
output "execution_role_arns" {
  value = merge({ for k, s in module.service : k => s.execution_role_arn }, { tools = aws_iam_role.tools_execution.arn })
}

output "task_role_arns" {
  value = merge({ for k, s in module.service : k => s.task_role_arn }, { tools = aws_iam_role.tools_task.arn })
}

output "private_subnet_ids" {
  value = module.network.private_subnet_ids
}

output "tasks_security_group_id" {
  value = module.cluster.tasks_security_group_id
}

output "alarm_topic_arn" {
  value = module.observability.alarm_topic_arn
}

output "smoke_secret_arn" {
  value = var.test_hooks ? lookup(module.secrets.secret_arns, "smoke", null) : null
}

output "athena_workgroup" {
  value = module.analytics.athena_workgroup
}

output "athena_database" {
  value = module.analytics.athena_database
}

output "lake_bucket_arn" {
  value = module.buckets.bucket_arns["lake"]
}

output "kms_key_arn" {
  value = module.kms.key_arn
}
