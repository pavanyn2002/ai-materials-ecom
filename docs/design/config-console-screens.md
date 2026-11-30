# Configuration console screens — design

| | |
|---|---|
| **Status** | Built 2026-11-26 against the defaults in §8 |
| **Plan task** | FS-08 (`PRODUCT_PLAN.md` §4, "Missing screens"); closes the screen gaps of R3-30, R3-32 and R3-38 in `screens-gap-audit.md` |
| **Inputs** | `adaptability.md` §3 (the register), §6.4 (document templates), §8.1 (providers), §10.3 (versions) |
| **Deployable** | `apps/ops` only; no service change and no migration |

---

## 1. Purpose and boundary

The register, the document-template language and checks, the provider instances with their
test connection, and configuration versions were built with their routes; the generic draft form
served the first two, and a version could not be opened. This task adds Ops' console screens:

1. **Document templates (R3-30).** `/settings/documents` lists the documents the release prints
   (statutory or not, the variables' version); `/settings/documents/{kind}` shows what a template
   may use (values, optional blocks, lists, partials with the locked ones marked) and an editor
   starting from the template printed today: **Check it** runs activation's checks over the
   kind's sample; **Open the printed sample** shows core-api's printed HTML on a page of its own;
   **Save** makes the register's new revision (a draft for a second person where core-api says
   so), landing on its history page.
2. **Providers (R3-32).** `/settings/providers`: each instance running here (taking new work or
   stopped, ready or why not, its last test), each adapter by kind (stand-ins marked, the names of
   the keys its secret holds), other services' kinds; **Test connection** on each instance, and
   on a provider instance's draft or in-force revision in Customise, so a draft can pass the test
   activation requires.
3. **A configuration version (R3-38).** `/settings/versions/{id}`, opened from the list: what made
   it, who and when, each setting value it changed (scope, before, after, from when) and each
   definition it activated or retired (linked to its history), and the rollback for an admin.

Not here: switching or readiness screens for payments (R3-33), a form per adapter's settings (the
JSON draft form serves), editing a template already in the register in this editor (its history
page's JSON form serves).

| # | Invariant |
|---|---|
| C1 | No secret reaches the browser. An instance holds only a secret's name; the providers page shows adapters' key names, never a value, and a test's answer is ok or one of core-api's safe reasons, in our words |
| C2 | "Test connection" is Ops' server calling core-api's route as the staff member (`providers:manage`, ten a minute); the browser never calls a provider |
| C3 | A template's printed sample is core-api's HTML, which it answers only for an allow-listed template; it opens as its own response (never inside an Ops page) with a sandboxing, script-free policy, and only from Ops' own pages (Origin) for a signed-in `customise:read` holder |
| C4 | Every value Ops shows is React text (escaped); the editor's HTML is shown in a textarea, never rendered |
| C5 | Each screen offers only what the role allows, and core-api checks again: `customise:read` to read, `customise:manage` to save a template, `providers:manage` to test, `config:read` to see a version's values (core-api leaves them out otherwise) |

## 2. Data

None. No table, column or migration.

## 3. Routes used, with permissions

| Route | Permission | Screen |
|---|---|---|
| `GET /admin/customise/documents` | `customise:read` | `/settings/documents`, `/settings/documents/{kind}` |
| `POST /admin/customise/documents/preview` | `customise:read` (10 a minute) | the editor's check, and `POST /settings/documents/{kind}/sample` (Ops route handler) |
| `POST /admin/customise/items` (kind `document_template`) | `customise:manage` (core-api: the kind's permission, two people where statutory or state-scoped) | the editor's save |
| `GET /admin/customise/providers` | `customise:read` | `/settings/providers` |
| `POST /admin/customise/providers/{itemId}/test` | `providers:manage` (10 a minute a person) | `/settings/providers`, `/settings/customise/provider_instance/{key}` |
| `GET /admin/customise/versions/{id}` | `customise:read`; values with `config:read` | `/settings/versions/{id}` |

## 4. Events

None new; core-api audits each test (`providers.instance.tested`) and each draft.

## 5. Screens

As §1; the settings navigation gains *Document templates* and *Providers* beside *Versions*.
Ops' console is English, as its other pages.

## 6. Settings

None new.

## 7. Tests

Ops `test/config-console.test.tsx`: the words and the template form (property-like cases for
scope, language, size, note), the test action (permission, item id, safe return path, reason
only), the providers page (no value, button by permission), the editor page, check and save, the
sample route (Origin, session, permission, allow-listed HTML only, its headers), and the version
page (values shown or not, links, rollback by permission).

## 8. Decisions taken unattended

| # | Decision | Why |
|---|---|---|
| D1 | The printed sample opens in a new tab from an Ops route handler, not in an iframe | Ops' CSP forbids framing; a page of its own keeps the draft's output out of Ops' pages (C3) |
| D2 | The editor starts from the shipped template, not a draft in the register | It is what prints today; a register revision is edited on its own history page |
| D3 | A test's outcome comes back in the URL as the instance and a known reason (unknown ones read `failed`) | Codes, never text, in URLs (as Ops' notices); nothing from the provider is shown |
| D4 | The scope field takes a two-digit state code; empty is every state | The register's `state:NN` without asking people to type the prefix |
| D5 | Values in a version are cut at 160 characters with the count left out | A long value (a JSON setting) must not swamp the table |

## 9. Left

- An e2e spec for these pages (Ops' suite would need a provider secret and a template draft;
  the app test covers the flows).
- Editing a register's template revision in this editor (D2).
