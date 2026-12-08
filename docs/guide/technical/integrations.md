# Integrations

Every external provider the platform talks to, how it plugs in, what this version ships as a
stand-in, and what a buyer configures to switch on a real one.

## Where things stand

**Production cannot boot with stand-ins.** Each service refuses its mock and log-only providers
when it runs as production (`NODE_ENV=production` and `APP_ENV` other than `staging`; the checks
are in each service's `src/config.ts`). This is deliberate: a mock would accept real customers'
money or messages and do nothing with them.

The adapters' interfaces, their mocks, the readiness checks and several real clients are built.
Real providers for the rest are contracted and wired per deployment, according to each buyer's
scope. A feature whose provider is not needed can be switched off instead. The current list of
what blocks a production start is in [product-release-readiness.md](../../product-release-readiness.md).

## The adapter seam

```mermaid
flowchart LR
  feature[Feature code] --> port[Provider interface<br/>e.g. PaymentProvider]
  port --> registry{Adapter registry}
  registry -->|"*_PROVIDER env default"| a1[mock / log]
  registry -->|provider_instance item| a2[real adapter]
  a2 --> secrets[(Secrets Manager<br/>env/providers/kind/name)]
```

- Each capability is an interface (a port) owned by the module or service that needs it, for
  example `PaymentProvider` in `services/payments/src/providers/types.ts`.
- Implementations are declared with `defineAdapter` (`packages/kernel/src/providers.ts`), which
  also lists the provider kinds and marks whether an adapter may run in production.
- An adapter is chosen in one of two ways:
  - the environment default, from a `*_PROVIDER` environment variable; or
  - a `provider_instance` definition item created in Ops Settings, Providers (adapter, settings,
    a secret reference, active flag, routing). Ops can test the connection; secrets are never
    shown.
- Provider secrets are read by name from AWS Secrets Manager (`<env>/providers/<kind>/<name>`),
  selected by `PROVIDER_SECRETS=env|aws`; `env` is refused in production. A new secret value is
  picked up within five minutes without a redeploy
  ([rotate-secrets.md](../../../infra/docs/rotate-secrets.md)).
- Design: [adaptability.md](../../design/adaptability.md) (provider instances).

## Provider by provider

"Real" means a client for a real provider exists in this version. "Stand-in" means only a mock or
log adapter exists, and a real one has to be written against the interface named.

### Money

| Capability | Interface and selector | Ships with | To switch on the real one |
|---|---|---|---|
| Payment aggregator: orders, refunds, transfers to linked accounts (sub-merchants), virtual accounts for bank transfers, payment links, subscriptions, settlement reports, webhooks | `PaymentProvider` (`services/payments/src/providers/`), `PAYMENTS_PROVIDER=mock\|razorpay` | Real: Razorpay (`razorpay.ts`), and a mock | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, optional `RAZORPAY_OFFERS`; point the provider's webhooks at `POST /v1/webhooks/{provider}` on payments. The customer checkout page in this version is a development card form to be replaced by the aggregator's checkout |
| Consumer lending and EMI | `LendingPartner` (`services/core-api/src/modules/financing/lending.ts`), `LENDING_PROVIDER=mock` | Stand-in; unset means financing is off. Card EMI and bank offers come through the payment aggregator | A regulated lending partner's adapter. Design: [lender-financing.md](../../design/lender-financing.md) |

Why money is routed this way: [PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md](../../../PAYMENTS_AND_ESCROW_COMPLIANCE_INDIA.md),
[ADR-0010](../../adr/0010-holds-refunds-and-webhooks.md),
[ADR-0011](../../adr/0011-releases-payouts-and-sub-merchants.md),
[ADR-0012](../../adr/0012-razorpay-settlements-and-reconciliation.md).

### Tax and compliance

| Capability | Interface and selector | Ships with | To switch on the real one |
|---|---|---|---|
| GST e-invoicing (IRN from the IRP through a GSP) | `EInvoiceProvider` (`services/payments/src/einvoice/`), `EINVOICE_PROVIDER=none\|mock\|gsp` | Real: a GSP client shaped on the government e-invoice API (`gsp.ts`), not yet tried against a GSP sandbox; and a mock | `EINVOICE_GSP_BASE_URL` (https); secrets `EINVOICE_GSP_CLIENT_ID`, `EINVOICE_GSP_CLIENT_SECRET`, `EINVOICE_GSP_USERS`, `EINVOICE_GSP_HOST`. Runbook: [e-invoices.md](../../runbooks/e-invoices.md) |
| GSTIN lookup and e-way bills | `GstServices` (`services/core-api/src/modules/gst/provider.ts`), `GST_PROVIDER=mock` | Stand-in | A GSP adapter for lookup and e-way bills |
| PAN and GSTIN verification, background checks for sellers | `VerificationProvider` (`services/core-api/src/modules/network/provider.ts`), `VERIFICATION_PROVIDER=mock` | Stand-in | A KYC provider adapter |

The other product's providers (the escrow bank for project milestones, workers' wage payouts,
e-sign for contracts) are not used by this product. Their selectors stay in the services' config
and are left unset.

### Messaging

| Capability | Interface and selector | Ships with | To switch on the real one |
|---|---|---|---|
| Email | `EMAIL_PROVIDER=log\|smtp\|ses` (`services/comms/src/config.ts`) | Real: Amazon SES (SESv2). SMTP is for the local Mailpit. Only SES is allowed in production | `SES_REGION`, `MAIL_DOMAIN`, `SES_EVENTS_TOPIC_ARN` (bounces and complaints), optional `SES_CONFIGURATION_SET`; the sending identity and DKIM, SPF and DMARC come from Terraform (`infra/terraform/modules/ses`) |
| SMS (including sign-in codes) | `MessagingProvider` (`services/comms/src/providers.ts`, `sender-adapters.ts`), `SMS_PROVIDER=log\|mock` | Stand-in | An SMS provider adapter, DLT registration, and the `comms.sms.dlt_entity_id` and `comms.sms.header` settings. Identity sends codes through Comms (`OTP_SENDER=comms`) |
| WhatsApp | Same interface, `WHATSAPP_PROVIDER=log\|mock` | Stand-in | A WhatsApp Business provider adapter and templates registered per language. Design: [messaging.md](../../design/messaging.md) |
| Web push | `PUSH_PROVIDER=none\|webpush` | Real (the `web-push` library, VAPID) | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` |
| Video meetings for consultations | `VideoMeetings` (`services/core-api/src/modules/scheduling/video.ts`), `VIDEO_PROVIDER=mock\|google` | Real: Google Meet through the Calendar API with a service account; and a mock | `GOOGLE_CALENDAR_SA_EMAIL`, `GOOGLE_CALENDAR_SA_PRIVATE_KEY`, `GOOGLE_CALENDAR_USER`, `GOOGLE_CALENDAR_ID` |
| Lead ads and call tracking for the CRM | `LeadAdsProvider`, `CallTrackingProvider` (`services/core-api/src/modules/crm/providers.ts`), `LEAD_ADS_PROVIDER=mock`, `CALL_PROVIDER=mock` | Stand-in | Provider adapters and their webhook secrets |

Without a real SMS or WhatsApp adapter, sign-in codes cannot reach phones, so this is the first
provider any production deployment needs.

### Operations

| Capability | Interface and selector | Ships with | To switch on the real one |
|---|---|---|---|
| Logistics and shipping (rates, booking, tracking webhooks) | `LogisticsProvider` (`services/core-api/src/modules/logistics/provider.ts`), `LOGISTICS_PROVIDER=mock` | Stand-in; unset means logistics is off | A carrier or aggregator adapter |
| Maps and geocoding | none | Not used: service areas are PIN-code prefixes | |

### AI

| Capability | Interface and selector | Ships with | To switch on the real one |
|---|---|---|---|
| Text generation (drafts, summaries, extraction) | `AiProvider` (`packages/ai/src/types.ts`), `AI_PROVIDER=mock\|anthropic\|bedrock\|off` | Real: Claude through the Anthropic API or Amazon Bedrock (`packages/ai/src/providers/claude.ts`); and a mock. The model is the `ai.model` setting, within an allow-list | `ANTHROPIC_API_KEY`, or for Bedrock an IAM permission and `AI_AWS_REGION` |
| Image embeddings for search by photo | `ImageEmbeddings` (`packages/ai/src/image-embeddings/`), `IMAGE_EMBEDDINGS_PROVIDER=off\|mock\|bedrock` | Real: Amazon Titan on Bedrock | `IMAGE_EMBEDDINGS_MODEL`, `IMAGE_EMBEDDINGS_DIMENSION`, `IMAGE_EMBEDDINGS_REGION` |
| Speech to text | `Transcription` (`packages/ai/src/transcription.ts`), `TRANSCRIPTION_PROVIDER=mock\|off` | Stand-in | A transcription adapter |
| Room-photo segmentation for the visualiser | `Segmenter` (`services/workers/src/segmentation.ts`), `SEGMENTATION_PROVIDER=off\|mock` | Stand-in | A segmentation model adapter |

Every AI call goes through the gateway: purpose switches, quotas, redaction and a call log
([ai-gateway.md](../../design/ai-gateway.md)).

### Platform services

| Capability | How | Ships with | To configure |
|---|---|---|---|
| Staff sign-in | Generic OIDC with PKCE (`services/identity/src/staff/sso.ts`); MFA checked from the `amr` claim | Real; a mock IdP container locally | `STAFF_SSO_ISSUER`, `STAFF_SSO_CLIENT_ID`, `STAFF_SSO_CLIENT_SECRET`, `STAFF_SSO_REDIRECT_URI`, `STAFF_SSO_RETURN_URLS`, `STAFF_EMAIL_DOMAINS`, `STAFF_SSO_REQUIRE_MFA` ([ADR-0006](../../adr/0006-staff-sign-in.md)) |
| Media storage | S3 with presigned uploads (core-api `MEDIA_BUCKET`, `MEDIA_PUBLIC_BASE_URL`; `MEDIA_SIGNING_ENDPOINT` where clients reach the storage at another address than core-api does, as in a container install); image variants with `sharp` and PDFs with headless Chromium in workers | Real; LocalStack locally | The bucket and CloudFront come from Terraform |
| Product search | OpenSearch (`services/search/src/opensearch.ts`), `OPENSEARCH_URL`, `SEARCH_INDEX_ALIAS` | Real client. Amazon OpenSearch Service needs SigV4 request signing, which is not wired yet (see `services/search/src/server.ts`) | A domain and a request signer |
| Analytics | `ANALYTICS_SINK=jsonl\|firehose` (`services/workers/src/sinks.ts`) | Real: Kinesis Firehose to S3; JSON lines locally | `FIREHOSE_STREAM`, `ANALYTICS_QUEUE_URL` |
| Error reporting and tracing | `@platform/telemetry` | Real: Sentry (errors only) and OpenTelemetry to X-Ray | `SENTRY_DSN`, `SENTRY_RELEASE`, `OTEL_EXPORTER_OTLP_ENDPOINT` |
| Content | Payload 3, self-hosted in `apps/cms` with S3 storage | Real | `PAYLOAD_SECRET`, `DATABASE_URL`, `MEDIA_BUCKET`, `MEDIA_PUBLIC_BASE_URL`, `WEB_URL`, `WEB_REVALIDATE_SECRET`, `CMS_URL` |

## Adding a real adapter

1. Implement the capability's interface in a new file next to the mock (for example
   `services/payments/src/providers/<name>.ts`), keeping provider calls outside database
   transactions ([ADR-0023](../../adr/0023-safe-errors-idempotency-and-the-inbox.md)).
2. Register it with `defineAdapter`, `production: true`, and declare its settings and secret
   names.
3. Verify webhooks by signature, and make webhook handling idempotent on the provider's event id.
4. Test it against the provider's sandbox; the mock's tests show the behaviour the feature expects.
5. In each environment, store the secret in Secrets Manager, create the provider instance in Ops,
   run its connection test and activate it (two people).
