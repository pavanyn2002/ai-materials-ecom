# Deployment mode and the feature catalogue — design

| | |
|---|---|
| **Status** | v1.0, 2026-11-25: built (TV-01, TP-00) against the defaults below; the defaults are the owner's to change |
| **Plan task** | TV-01 (deployment mode), TP-00 (feature catalogue), product plan Phase FN |
| **Inputs** | Owner, 2026-11-24/25 (sell as SaaS or as IP to one company: one switch; "make this customisable"); `configuration.md` (the register, C6, C10); `adaptability.md`; `identity.md` §4.4 |
| **Deployable** | `packages/kernel` (`platform-mode.ts`: modes, gates, parse); `services/core-api` (`PLATFORM_MODE`, settings `modeDefaults`, `settings/features.ts`, `src/feature-catalogue.ts`, `GET /admin/platform`, `GET /admin/features`, `platform` and `features` in `GET /v1/settings/public`); `services/identity` (`PLATFORM_MODE`, self-serve kinds, `POST /admin/orgs`); `packages/authz` (`orgs:manage`); `apps/ops` (`/settings/features`); Terraform (`platform_mode`); `.env.example`, `scripts/db-reset.ts` |

---

## 1. Purpose and boundary

The owner may run the platform as a marketplace (SaaS) or sell it to one company. One environment switch, **`PLATFORM_MODE`** (`saas` | `company`, unset = `saas`), says which, and every service that needs it reads it once at start. The mode does three things:

1. **Gates**: features a mode turns off are refused by the services (`FEATURE_OFF`, 403) and hidden by the apps (§2).
2. **Mode defaults**: a setting may ship a different default per mode (`modeDefaults`); a value Ops saved still wins (§3).
3. **Shows itself**: Ops' Features page shows the mode, read-only; the apps read it from the public settings (§4).

The **feature catalogue** (TP-00, §6) lists every optional feature that a deployment switches with a setting: its key, what it does, the modes it suits, its default per mode, whether a business may override it and what it depends on. Ops switch them on one page.

It does **not**: host several companies in one deployment (configuration.md Q1 stands); bill anyone; change who owes tax (see Q-M3). It is separate from the edition (`PLATFORM_EDITION`, [editions.md](editions.md)), which says which product runs; the two combine freely.

| # | Invariant |
|---|---|
| M1 | The mode is read once at start from `PLATFORM_MODE`: unset or empty is `saas`; any other value stops the service (never a silent fallback that would open what a company closed) |
| M2 | A company deployment never has a gate a marketplace lacks: company is saas with things turned off (a test over the table) |
| M3 | **A mode change never loses data.** It only hides and refuses. Rows made in the other mode stay, are read as before and come back unchanged when the mode is switched back |
| M4 | A setting's shipped default may differ by mode (`modeDefaults`); each mode's default passes the key's validation at boot; a statutory key has none (configuration.md C6); saas's default is the constant it always was (C10) |
| M5 | Every boolean `*.enabled` setting is in the catalogue or on the short list of statutory guards (`NOT_FEATURES`); boot fails otherwise |
| M6 | A catalogue entry marked `reviewFirst` (a money or contract term) defaults off in every mode; boot fails otherwise |
| M7 | A feature's dependencies are features; there is no cycle. A missing dependency is a warning, never a forced change |

## 2. The mode's gates (`packages/kernel/src/platform-mode.ts`)

| Gate | saas | company | Where it is enforced |
|---|---|---|---|
| `partnerSelfOnboarding`: sellers open their own business | on | **off** | Identity's self-serve kinds: `seller` answers `SIGNUP_CLOSED` (403); households and trade buyers stay open. Staff open partners with `POST /admin/orgs` (§5) |
| `materialsMarketplace`: the storefront and Seller Hub | on | on | Unchanged; in company mode sellers are invited (`partnerSelfOnboarding` off) |
| **Who the operator is** | the marketplace's operator (Ops staff run it; it earns commission) | the company (Ops staff are its employees; its clients are the customers) | `operator` in the platform answer; `brand.*` is the company's own identity in company mode |

The kernel's table also holds the other product's gates (`proPlans`, `projectBilling`, `publicDirectory`, `operatorMatching`, `vendorWorkspaces`). Nothing in this product reads them.

## 3. Mode defaults

`SettingDefinition.modeDefaults?: Partial<Record<PlatformMode, value>>`. `createSettings({ mode })` builds the registry with `definitionsForMode`: each `default` becomes the mode's, and `modeDefaults` lists every mode's (saas's included) for Ops. Groups read their keys from that registry. Nothing is written to the register: a saved row wins in either mode, so switching back restores the other default exactly.

The one mode default built so far (`projects.shortlist.size`) is the other product's. A new one is declared on its setting.

## 4. API and screens

| Route | Auth | |
|---|---|---|
| `GET /v1/settings/public` | public | Gains `platform` (`mode`, `operator`, each gate on or off) and `features` (each catalogue key: on for the deployment now: its value and its gate) |
| `GET /admin/platform` | `config:read` | The mode, the operator, the gates in both modes, and every mode-dependent setting with its defaults and value now |
| `GET /admin/features` | `config:read` | The catalogue (§6) with each feature's defaults per mode, value, gate, missing dependencies, whether a business may override, and whether it changes here (immediate) and with one or two people |
| `POST /admin/orgs` (Identity) | `orgs:manage` (new; admin) | §5 |

Switching a feature is a value of its setting (`POST /admin/settings/:key/values`, scope `default`): its edit permission, its second person and its history apply. A business's own value (`party:<org>`) is set on the setting's page.

**Screens.** Ops: Settings › **Features** (`/settings/features`): the mode card (read-only, the gates in both modes, the mode-dependent settings), the catalogue with a switch per immediate feature (a dated one links to its setting), warnings for missing dependencies and for terms awaiting review, and "Open a partner's business" for `orgs:manage`. Seller Hub: `SIGNUP_CLOSED` has a message. The web storefront has no partner sign-up link to hide. Apps treat an unread answer as "show" (the services refuse anyway).

## 5. Opening a partner's business (company mode's onboarding)

`POST /admin/orgs` `{ kind: seller, displayName, legalName?, owner: { kind: phone | email, value } }`: the contact is checked first (`CONTACT_INVALID`, nothing opened), then the organisation is opened (`identity.org.created.v1`, audit `org.opened_for_owner` without the contact) and an **owner invitation** is sent exactly as a team invitation is. The invitee signs in with that phone or email (OTP) and accepts under their invitations; they then own the business and apply for verification as any seller. Works in both modes. It also unblocks `identity.signup.self_serve_kinds` (held back until Ops could open an organisation, configuration.md S3).

## 6. The feature catalogue (TP-00)

`services/core-api/src/feature-catalogue.ts`, one typed line per feature:

```ts
defineFeature('commerce.matching.enabled', {
  does: 'Supplier invoices are matched against the purchase order and what was received.',
  suits: ['saas', 'company'],
  gate: 'materialsMarketplace',
  dependsOn: ['commerce.purchase_orders.enabled'],
});
```

The setting (declared in its module) carries the rest: its default (`default`, `modeDefaults`), its label and group, and whether a business may override (`scopes` includes `party`). `assertCatalogue` runs when the app is built (M5–M7). This product's switches are the materials features behind `materialsMarketplace`, invoice discounting (marketplace only, review first), equipment hire and review replies. The file is shared, so it also lists the other product's switches (`projects.*`, `design.*`, `labour.*`, `permits.*`, `plant.*`, `costing.*`, `reports.*`, `financing.milestone_discounting.enabled`, `network.directory.enabled`). Not features: `tax.cash_receipts.enabled` and the other product's labour guards (statutory).

**Adding a feature:** declare `<module>.<feature>.enabled` (boolean, with `modeDefaults` where a mode differs, `party` in scopes where a business may choose) and add one `defineFeature` line; a money or contract term adds `reviewFirst: true` and ships off in both modes.

## 7. Failure modes

| Case | Behaviour |
|---|---|
| `PLATFORM_MODE` misspelt | The service does not start, naming the variable |
| Services started with different modes | Each enforces its own; Ops' page shows core-api's. Terraform sets one variable for all; locally `db:reset` writes one value to both |
| Switched back to saas | Self-signup and the saas defaults return; nothing was deleted |
| A feature switched off while others depend on it | Allowed; the page warns on the dependants |
| core-api unreadable from an app | The app shows everything; the services refuse what is off |

## 8. Tests

- Kernel (`platform-mode.test.ts`): parse (unset, trimmed, refused; a property over strings), the table, M2, `FEATURE_OFF`.
- core-api (`platform-mode.test.ts`): mode defaults (each mode, validation, statutory refused); the catalogue fits the registry with nothing left out, and its checks (unknown, non-boolean, cycle, a term shipped on); Postgres: the public answer in both modes, Ops' platform and features pages, switching a feature off shows the warning and the public `features`.
- Identity (`platform-mode.test.ts`): self-serve kinds per mode, a company refusing seller signup, staff opening a business whose owner accepts and owns it, refusals (bad contact opens nothing, a household, staff without the permission, a customer).
- Ops (`features.test.ts`).

## 9. Decisions taken unattended

| # | Decision | Default built | Why |
|---|---|---|---|
| D1 | Where the mode lives | **Environment, not a setting** | The owner asked for one environment switch; a setting could be flipped by any admin, and some gates (Identity's signup) are read at start |
| D2 | Hard gates vs settings | **Gates for what a business model forbids** (partner self-signup, and the other product's billing gates); **settings with mode defaults for the rest** | A company may want a feature on that a marketplace keeps off, or the reverse |
| D5 | Partner onboarding in company mode | **Staff open the business with an owner invitation** (Identity, `orgs:manage`) | Reuses invitations and OTP; no new table; works in both modes |
| D6 | How apps learn the mode | **From core-api's public settings**, not their own env | One source of truth: an app and core-api cannot disagree |
| D8 | Statutory `*.enabled` keys | **Not features** (`NOT_FEATURES`) | They follow the law, not a product choice |
| D9 | Feature state the apps read | **The deployment's value and its gate** | A business's own value is enforced by the service where it acts; apps hide by the deployment-wide state |
| D10 | Migration | **None** (0212 unused) | The mode is environment; mode defaults and the catalogue are code |

**Open for the owner:** Q-M1 the defaults in §2 and §3; Q-M2 whether a company keeps the public storefront open to anyone (built: on); Q-M3 (CA) a company selling its own goods is not an e-commerce operator, so TCS (CGST s.52) and TDS (194-O, now s.393) on its own business may not apply, and commission to itself is circular; built: unchanged until the CA confirms, the company sets its commission to 0 in Settings.
