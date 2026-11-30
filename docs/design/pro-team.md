# Pro team — design

| | |
|---|---|
| **Status** | Draft v0.1, 2026-10-22: built against the defaults in §9 |
| **Plan task** | R2-30 |
| **Inputs** | R2 plan row R2-30; `identity.md` (§3 roles, §4.4 invitations, sessions); `network.md` (I1, I2, Q1: supervisors and crew are checked with team management); `pro-app.md` (Q3: owners alone see money until team roles); `configuration.md` §S3 (named defaults); ASVS 4.0 V3.3.4 |
| **Deployable** | `services/identity` (roles, invitations, removal, sessions; migration `0008_pro_team`); `services/core-api` module `network` (a member's own background check, a site's supervisor; migration `0096_pro_team`) and the route permissions of `projects`; `apps/pro` (team, devices); `apps/web` (account security) |

---

## 1. Purpose and boundary

A vendor business is more than its owner. R2-30 lets the owner:

1. **Invite people by phone** into one of four roles: owner, estimator, site supervisor, accountant.
2. **Give each role only its part of Pro**: the accountant sees money, the supervisor posts updates and completes milestones, the estimator quotes; only owners manage the team and the business.
3. **Require a background check of anyone who visits homes** (network.md Q1): each person consents to and passes their own check, and a supervisor without a valid one cannot be put on a site.
4. **Remove someone**, which ends the sessions they had open in the business.

Everyone, customer or vendor, gets a **signed-in devices** screen (ASVS 3.3.4): every session, signing out one, or all but this one.

It does **not**: add crew without accounts, attendance or checklists of tasks (R2-31); custom roles or per-person permissions; a check of the customer's household.

| # | Invariant |
|---|---|
| T1 | Roles are product structure in code (`ORG_ROLES`); a role's permissions are the same in every vendor business. `estimator`, `supervisor` and `accountant` exist only in vendor organisations (422 `ROLE_NOT_FOR_ORG`) |
| T2 | A business has at most `TEAM_DEFAULTS.maxMembers` active members and live invitations together (409 `TEAM_FULL`); an invitation lives `TEAM_DEFAULTS.inviteDays` |
| T3 | Removing a member revokes, in the same transaction, every live session of theirs whose active organisation is that business (reason `member_removed`); their other sessions stay |
| T4 | A member's background check is their own (network I1): the signed-in member consents for themselves; the owner sees only whether it is running and whether it is valid. A member check never counts for the business's eligibility (I2), and the business's check never for a member's, except that the owner who consented to the business's check is checked by it |
| T5 | A site's supervisor is an active member of the business in the role `supervisor` or `owner` whose own latest finished check is valid now (clear, or adverse and cleared by Ops, not expired); otherwise 422 `CHECK_REQUIRED` or `NOT_A_SUPERVISOR`. A site has at most one current supervisor |
| T6 | A user can list and revoke only their own sessions; "sign out all others" keeps the current one |

## 2. Data model

**Identity.** `memberships` gains `invite_hint` (the masked phone or email of a pending invitation, so the team list can show it; null once accepted). No role tables: roles stay code (identity.md, slice 1).

**core-api, `network`.** `background_checks` gains `scope` (`party` · `member`, default `party`). The one-open-check index becomes two: one open party check per business, one open member check per (business, subject). `network_site_supervisors` (`nss_…`): `org_id`, `project_id`, `user_id`, `assigned_by`, `assigned_at`, `ended_at`, `ended_by`; one current row per project.

## 3. Roles and permissions

New permissions: `org:projects:quote` (accept or decline an invitation to quote, book a site visit, send, withdraw and preview quotes, answer quote questions), `org:projects:site` (post updates and messages, complete a milestone or a quick job) and `org:network:own_check` (start or withdraw one's own background check). The routes above move from `org:projects:manage` to these; the owner holds all three, so nothing changes for owners.

| Permission | owner | estimator | supervisor | accountant | member |
|---|---|---|---|---|---|
| `org:read`, `org:addresses:read`, `org:network:read`, `org:projects:read`, `org:network:own_check` | ✓ | ✓ | ✓ | ✓ | ✓ (no own check) |
| `org:templates:read`, `org:scheduling:read` | ✓ | ✓ | ✓ | | ✓ |
| `org:projects:quote` | ✓ | ✓ | | | |
| `org:projects:site` | ✓ | | ✓ | | |
| `org:money:read` | ✓ | | | ✓ | |
| `org:crew:manage` (R2-31, crew-attendance.md Q6) | ✓ | | ✓ | | |
| `org:manage`, `org:members:*`, `org:projects:manage`, `org:money:manage`, `org:network:manage`, `org:templates:manage`, `org:scheduling:manage` | ✓ | | | | |

`member` stays for households, sellers and trade buyers. `GET /v1/me` answers the active organisation's `permissions`, so apps show what a role can do without repeating this table.

## 4. API

| Route | Auth | |
|---|---|---|
| `POST /v1/orgs/:orgId/members/invite` | `org:members:invite` | Gains the three roles (T1) and the cap (T2) |
| `PATCH /v1/orgs/:orgId/members/:userId` | `org:manage` | T1; the last owner stays (`LAST_OWNER`) |
| `DELETE /v1/orgs/:orgId/members/:userId` | `org:members:remove` | T3 |
| `GET /v1/orgs/:orgId/members` | `org:read` | Gains `contact` (an invitation's masked phone) and `expiresAt` |
| `GET /v1/me` | user | Gains `permissions` |
| `GET /v1/me/sessions`, `DELETE /v1/me/sessions/:id` | user | As before |
| `POST /v1/me/sessions/revoke-others` | user | T6; answers `{ revoked }` |
| `POST /internal/subjects/facts` | `subjects:facts:read` | Gains `members` (user and role) for an organisation |
| `GET /v1/orgs/:orgId/network/team` | `org:network:read` | Each person's check state (`none` · `running` · `valid` · `invalid`) and the sites' supervisors |
| `POST /v1/orgs/:orgId/network/team/background-check` | `org:network:own_check` | T4: as the business's check, on the signed-in member, `scope = member` |
| `DELETE /v1/orgs/:orgId/network/team/background-check` | `org:network:own_check` | DPDP withdrawal of one's own member checks |
| `PUT /v1/orgs/:orgId/network/team/sites/:projectId` | `org:projects:manage` | `{ userId }`; T5; the project must be the business's |
| `DELETE /v1/orgs/:orgId/network/team/sites/:projectId` | `org:projects:manage` | Ends the current supervisor |

## 5. Rules

- Identity `roles.ts`: `ORG_ROLES`, `ORG_ROLE_KINDS` (which roles an organisation kind may use); `TEAM_DEFAULTS` in `orgs/service.ts`.
- Network `checks.ts`: a member check reuses the business's flow (consent first, the yearly limit, Ops' review of an adverse result, the poll) with `scope = member`; a proprietor's PAN rule does not apply to members; an adverse member result never suspends the business. `memberCheckState` is `backgroundReasons` over the subject's own checks, either scope.

## 6. Calls to other modules

Network asks Identity's `/internal/subjects/facts` for the business's members and roles (T5) and reads `projects.vendor_org_id` through a port wired in `app.ts`. Comms already sends the invitation (identity.md §4.4).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| Identity down while a supervisor is assigned | 503 `MEMBERS_UNAVAILABLE`; nothing assigned |
| A supervisor's check lapses after assignment | They stay on the site; Pro shows the check as `invalid` (Q4) |
| A removed member's other tabs | Their session in that business is revoked at once (T3); other services stop within 60 s (identity I4) |
| The last owner removed or demoted | 409 `LAST_OWNER` |

## 8. Tests

- Identity: the matrix per role (unit); invitations with each role, `ROLE_NOT_FOR_ORG`, `TEAM_FULL`; **removing a member ends their sessions** in that business and not elsewhere; `GET /v1/me` permissions; revoke one, revoke all others.
- core-api: **a supervisor without a clear check cannot be assigned to a site**, nor someone not a supervisor; with a clear member check they can; a member check does not make the business eligible; an adverse member result does not suspend it; authz per role and route over the moved project routes.
- Apps: Pro's permission gates and labels; web's device labels. Playwright: `apps/pro/e2e/team.spec.ts`.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | How many people in a business | **25**, active and invited together (`TEAM_DEFAULTS.maxMembers`) |
| Q2 | Does the accountant pay for materials or make payment links | **No: reads money only**; owners spend |
| Q3 | Do estimators and supervisors see quote amounts on a job | **Yes**, through `org:projects:read` as members do today; hiding them needs a split read |
| Q4 | A supervisor whose check lapses on a live site | **Stays assigned**; the owner sees the state and replaces them |
| Q5 | Supervisors per site | **One current** (R2-31's crew and attendance hang from it) |
