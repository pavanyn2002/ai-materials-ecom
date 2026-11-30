# Identity and team screens — design

| | |
|---|---|
| **Status** | Built 2026-11-25 against the defaults in §9 |
| **Plan task** | FS-03 (`PRODUCT_PLAN.md` §4, "Missing screens"); closes the screen gaps of R2-30 and R0-05 in `screens-gap-audit.md` |
| **Inputs** | `identity.md` (§3 roles, §4.4 invitations, §4.6 step-up, §5 admin routes); `pro-team.md` (T1, T2) |
| **Deployable** | `apps/ops`, `apps/pro`, `apps/seller`, `apps/web`; one additive field in `services/identity` (no migration) |

---

## 1. Purpose and boundary

Identity's back end for invitations, user administration and contact changes was built and
tested, but people could only reach it through the API. This task gives each route a screen:

1. **The invitee (R2-30).** A person invited to a business sees the invitation after signing in
   and accepts or declines it, in the app that business works in: Pro for a vendor, Seller Hub for
   a seller, the customer site for a household or a trade buyer.
2. **Ops user administration (R0-05).** A person's account page (status, contacts masked,
   businesses, devices signed in on) with suspend, reactivate and sign out everywhere; disabling a
   staff member from the staff list; and the list of roles and what each allows.
3. **A person's own phone and email (R0-05).** Adding or replacing a phone or email, and removing
   one, after a step-up code to their current contact, in each app's account settings.

It does **not** change who may do what, add a reason to the admin routes (none takes one), add a
user list to Ops (search finds people by phone, email or id), or let a person rename themselves.

| # | Invariant |
|---|---|
| S1 | Each screen offers only what the signed-in person's permissions allow; Identity checks the same permission again (`users:read`, `users:suspend`, `users:sessions:revoke`, `staff:manage`, `roles:read`) |
| S2 | A change of contact always takes a step-up code to an existing contact first, then a code to the new one (identity.md §4.6); the screens never skip or cache either |
| S3 | A contact's full value never appears in a URL or in Ops: pages show Identity's masked form; a new contact's value goes only in a form body |
| S4 | An app lists only the invitations it can act on, by the inviting organisation's kind; accepting one makes that business the session's active one |
| S5 | A state-changing admin action opens a dialog that says what it does before it is done, and its outcome comes back as a notice or a refusal in words |

## 2. Data

No new tables and no migration. `GET /v1/me/invitations` gains `orgKind` (the inviting
organisation's kind: `household`, `vendor`, `seller`, `trade_buyer`, `platform`), read from the
join it already made, so each app can filter (S4). Additive; the contract is regenerated.

## 3. Routes used, with permissions

| Route | Auth | Screen |
|---|---|---|
| `GET /v1/me/invitations` | user | Pro `/setup` and `/profile`; Seller Hub `/setup` and `/account`; web `/account/projects` and `/account/trade` |
| `POST /v1/me/invitations/{membershipId}/accept`, `/decline` | user | the same; accept then `POST /v1/me/active-org` |
| `POST /v1/me/step-up`, `/v1/me/step-up/verify` | user | Pro `/contacts`; Seller Hub `/account`; web `/account/security` |
| `POST /v1/me/identities`, `/v1/me/identities/verify`, `DELETE /v1/me/identities/{identityId}` | user, after step-up | the same |
| `GET /admin/users/{userId}` | staff `users:read` | Ops `/people/{userId}` |
| `POST /admin/users/{userId}/suspend`, `/reactivate` | staff `users:suspend` | Ops `/people/{userId}` |
| `POST /admin/users/{userId}/sessions/revoke-all` | staff `users:sessions:revoke` | Ops `/people/{userId}` |
| `POST /admin/staff/{userId}/disable` | staff `staff:manage` | Ops `/admin/staff` |
| `GET /admin/roles` | staff `roles:read` | Ops `/admin/roles` (Admin › Roles) |

## 4. Events

None new. Identity already audits each change (`user.suspended`, `user.reactivated`,
`staff.disabled`, `session.revoked`, `identity.added`/`replaced`/`removed`) and emits
`identity.membership.changed.v1` on accept and decline.

## 5. Screens

**Ops.** Search's People rows link to `/people/{userId}`. The page shows the person's status
badge, id, joined and last-active times, how many devices they are signed in on, their contacts
(masked, verified or not) and their businesses (name, id, role, membership). The Actions card
offers, by permission and state: *Suspend* (active), *Reactivate* (suspended), *Sign out
everywhere* (a live session); an erased person takes none. Each opens a route dialog (TF-UI-31)
that says what happens, then posts and comes back with a notice. A link opens their projects,
jobs and orders in search. `/admin/staff` gains a *Disable* link per active staff member other
than oneself, with its own dialog. `/admin/roles` lists staff roles and business roles, each
with its permissions grouped by area, read only.

**Invitations (Pro, Seller Hub, web).** A list of pending invitations: the business, the role and
when it lapses, with *Accept* and *Decline*. In Pro and Seller Hub it heads `/setup`, where a
person with no business of their own lands after signing in, and shows again on the profile or
account page for someone who already works for one; on the customer site it shows on the projects
page, where signing in lands, and on the trade page. Accepting switches the session to that
business and opens the app's home (the customer site stays on the page it was answered from).

**Your phone and email (Pro, Seller Hub, web).** The person's contacts (masked, primary marked),
then a four-stage flow kept in the URL: *Change your phone or email* sends a code to the primary
contact (`?stage=confirm`); the code confirms it (`?stage=change`, ten minutes); the person gives a
phone or email, ticking *Replace my current one* to swap rather than add, or removes a contact
while keeping at least one; a code to the new contact (`?stage=verify`) completes it. A lapsed
step-up returns to the start with a message to confirm again.

## 6. Settings

None. The step-up window (ten minutes) and invitation life (`TEAM_DEFAULTS.inviteDays`) are
Identity's, unchanged.

## 7. Tests

- Identity: the invitation list answers `orgKind` (`orgs.test.ts`).
- Ops app: what a staff member is offered on a person for every status and subset of the three
  permissions (never an action they lack), whom the staff list offers to disable, the roles'
  grouping, the search row's link, and that every notice and refusal has words
  (`people.test.ts`, `search.test.ts`).
- Pro, Seller Hub, web app tests: the invitation filter by kind, the contact flow's stages and
  input checks, and the new messages.
- Playwright: Ops `people.spec.ts` (sign out everywhere, suspend, reactivate, roles, disable
  staff); Pro `team.spec.ts` now **accepts the invitation through `/setup`**, and
  `account.spec.ts` declines one and changes a contact; Seller Hub `account.spec.ts` and web
  `account-identity.spec.ts` accept and decline through the UI and change a contact with codes
  read from Mailpit. Each checks axe.

## 8. Failure modes

| Case | Behaviour |
|---|---|
| Identity cannot list invitations | The page renders without the list; nothing else breaks |
| The invitation was withdrawn, answered elsewhere or lapsed | `NOT_FOUND` worded as withdrawn or lapsed |
| Already a member | `ALREADY_MEMBER` in words |
| Step-up older than ten minutes | `STEP_UP_REQUIRED`: back to the start, asked to confirm again |
| The new contact is someone else's | `IDENTITY_IN_USE` in words |
| Removing the last contact | `LAST_IDENTITY` in words; the button shows only with more than one |
| Disabling the last admin, or one of the last two admins in every city | `LAST_ADMIN` / `LAST_UNSCOPED_ADMIN` in words |
| A crafted form to disable oneself | Refused in Ops before Identity is called |

## 9. Decisions taken unattended

| # | Question | Default built | Why |
|---|---|---|---|
| D1 | How an app knows which invitations are its own | **`orgKind` added to `GET /v1/me/invitations`** | One additive field from a join already made; otherwise a seller invitation accepted in Pro would join a business Pro cannot open |
| D2 | Which kinds the customer site lists | **Household and trade buyer** | Those are the businesses the site serves; vendors and sellers use their own apps |
| D3 | A reason for suspend, reactivate, sign out and disable | **None asked** | No route takes one; the audit row records who and when. Adding a reason is a later Identity change |
| D4 | Where Ops' person page lives | **`/people/{userId}`, linked from search's People rows** | Search already finds people exactly by phone, email or id; a user list stays out of scope |
| D5 | Disabling oneself | **Not offered, and refused in Ops** | Another admin disables you; avoids locking oneself out by a stray click |
| D6 | Confirmation of admin actions | **The route dialog (TF-UI-31)** | The admin's existing pattern; works without script |
| D7 | Where the contact flow keeps its state | **The stage and challenge id in the URL; where the step-up code went is shown from Identity's masked answer** (Pro: a ten-minute httpOnly cookie; Seller Hub: read again from `/v1/me`; web: the URL, shown only when it has Identity's masked form) | As sign-in does; a challenge id is useless without the code, a crafted link cannot make a page name a contact, and the new contact's value never enters the URL (S3) |
| D8 | Pro's contacts page | **`/contacts`, linked from the profile beside signed-in devices** | Pro's profile is the business's; a person's own contacts sit with their devices |
| D9 | Seller Hub's account page | **New `/account`** | Seller Hub had no personal settings page; the contacts and the invitations need one |
| D10 | Role names in the roles list | **The role keys in words, permissions as their codes** | The list is for staff who configure access; the codes are what the audit log and errors name |
| D11 | An invitation answered after it lapsed or was withdrawn | **Its own words** (`invitation_gone` / `INVITATION_GONE`), not the apps' general not-found text | The general text says to refresh a page, which does not help here |
