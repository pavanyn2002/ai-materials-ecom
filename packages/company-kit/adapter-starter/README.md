# Adapter starter

A starting point for a company that adds its own provider (an SMS gateway, a carrier, a
verification service) behind the platform's adapter seam. It is a worked example for the kind
`sms`; the same shape fits every kind in `PROVIDER_KINDS` (`packages/kernel/src/providers.ts`).
The seam itself is described in
[integrations.md](../../../docs/guide/technical/integrations.md) ("The adapter seam" and "Adding
a real adapter").

## The three parts

| File | What it is |
|---|---|
| `gateway.ts` | The interface the module calls: here, send one text message to an Indian mobile number and get the provider's reference back. A real kind's interface lives in the service that owns the kind (for SMS, Comms' `Sender` in `services/comms/src/senders.ts`); implement that one, not this. |
| `stand-in.ts` | A stand-in adapter (`production: false`, no secrets) that records messages in memory, for local work and tests. The console refuses it in production. |
| `http-adapter.ts` | A real adapter's skeleton (`production: true`): settings `{ baseUrl, senderId }` checked with zod (`baseUrl` must be https to a public host), the secret `API_KEY`, no webhooks. Its `test` makes the cheapest call with no side effect and names a safe reason when it fails. |

`adapter.test.ts` runs the adapter contract (`describeAdapterContract` from
`@platform/company-kit/adapter-contract`) against both, plus tests of each gateway's behaviour.

## Adding a real provider

1. Find the service that owns the kind in `PROVIDER_KINDS` (`payments`, `comms` or `core-api`).
2. Copy this folder into that service next to its other adapters (for SMS, beside
   `services/comms/src/sender-adapters.ts`) and rename the adapter: `name` must match
   `ADAPTER_NAME` and be unique for its kind.
3. Make `create` return the service's own interface for the kind, and replace the HTTP calls with
   the provider's API. Keep the key out of logs, answers and errors; keep provider calls outside
   database transactions.
4. Register the adapter in that service's adapter list (for Comms, `senderAdapters` in
   `services/comms/src/sender-adapters.ts`; for Payments, `services/payments/src/providers/adapters.ts`).
5. If another service must know the adapter's name (core-api checks the names of Payments' and
   Comms' adapters when a provider instance is drafted), add it to `REMOTE_ADAPTERS` in
   `packages/kernel/src/providers.ts`.
6. If it is to be the environment's default provider, add its name to the service's
   `*_PROVIDER` setting (for SMS, `SMS_PROVIDER` in `services/comms/src/config.ts`).
7. Run `describeAdapterContract` in the adapter's test, with valid settings, its secrets, the
   secrets the provider refuses and a bad configuration; add a test against the provider's
   sandbox.
8. In each environment, store the secret in Secrets Manager as `<env>/providers/<kind>/<name>`,
   then create the provider instance in Ops (Settings, Providers), run its connection test and
   activate it (two people).
