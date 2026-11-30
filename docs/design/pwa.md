# PWAs as the apps: web push, camera, offline reading, install — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-25: built (R3-03) against the defaults in §9; see "Built" and "Decisions taken unattended" |
| **Plan task** | R3-03 |
| **Inputs** | R3 plan §1 (Apps), W3, row R3-03, D20 (PWA only, no store apps, chosen by the owner); `messaging.md` §6, M6, M7 (web push as built in R1-08); `communications.md` §11 (SVC-15: push endpoints); `notification-preferences.md` (R2-67: N1–N5, quiet hours); `pro-app.md` Q7 (offline beyond daily updates, deferred here); `public-site.md` W6, Q10 (web caches nothing personal); `visual-search.md` §4 (the photo page); `seller-pos.md` §4.1 (the counter's worker); `identity.md` (sessions, `identity.session.revoked.v1`) |
| **Deployable** | `services/comms` (devices per app and session, push routed by the link's app, session end; migration `0010_push_devices`); `packages/contracts` (the comms routes); `packages/ui` (the push switch, the device list, the install prompt, the camera); `apps/web`, `apps/pro`, `apps/seller` (`/api/push`, the notifications pages, the workers, manifests); `scripts/db-reset.ts` and Terraform (`identity.session.` to Comms) |

---

## Built

As drafted, except where "Decisions taken unattended" says otherwise. Code:

- **Comms** (`src/push.ts`, `src/push-devices.ts`, `src/routes-push.ts`; `notify.ts`, `dispatch.ts`, `server.ts`; migration `0010_push_devices`): `app`, `label` and `session_id` on `push_subscriptions` (a check keeps `app` to the three apps), registration with the app and the session, `GET /v1/me/push-subscriptions` (the caller's own, with the endpoint's hash and `thisSession`) and `DELETE /v1/me/push-subscriptions/{id}`; `pushAppOf` routes a notification's push to the devices of its link's app in the notifier (queued only when there is one) and the dispatcher (each attempt); an accepted push sets `last_used_at`; `forgetSessionDevices` runs in the event consumer on `identity.session.revoked.v1`, routed to Comms' queue in `scripts/db-reset.ts` and Terraform. The smoke suite registers its browser for Pro.
- **`@brand/ui`** (`src/pwa/push.ts`, `components/push-switch.tsx`, `push-devices.tsx`, `install-prompt.tsx`, `camera-capture.tsx`, styles under `.ui-push`, `.ui-push-devices`, `.ui-install`, `.ui-camera`): the browser rules (support, iPhone and its Safari, installed or not, the key's bytes, the subscription's body, the device's name, the endpoint's hash) and the four components.
- **Apps**: `public/sw-push.js` (the same file in web, Pro and Seller Hub, imported by each `sw.js`; Seller Hub sets its SVG icon), `/api/push` in each (GET the key, POST register with the app's name, DELETE this browser), the switch and the device list on each notifications page with a remove action (`device_removed`), the install prompt in the signed-in frames, manifests with `id` and shortcuts (`src/lib/pwa.ts` in Pro and Seller Hub). Pro: the read screens in `src/lib/offline.ts` and `public/sw.js` (network first, kept per viewer, 40 at most, 7 days, build assets kept), the `x-pro-viewer` header from the proxy, the read cache cleared at sign-out, `OfflineNotice` in the frame, the offline page naming what still opens, and `CameraCapture` in the photo picker. Web: `CameraCapture` on search by photo, `camera=(self)` on `/search/photo` only. Seller Hub: the worker registered from the hub's frame too. `sw-push.js` is served `no-cache` by web and Pro, as `sw.js` is.
- **Tests**: Comms `push.test.ts` (devices, routing by app, the push choice, revoked sessions) and `personal-data.test.ts` (registration's new shape); `@brand/ui` `pwa.test.tsx`; Pro `pwa.test.ts` (with `worker-harness.ts`, a fake worker world for `sw.js` and `sw-push.js`), `push-route.test.ts`, `proxy.test.ts`; web `push.test.ts`; Seller Hub `pwa.test.ts`. Playwright: Pro `pwa.spec.ts` (§8's two rows), web and Seller Hub `notifications.spec.ts`.

## Decisions taken unattended

The owner was not available (R3-03 built by a helper of the real estate lane); each call takes D20 and W3 or their simplest reading, and is open to change:

| # | Decision | Why |
|---|---|---|
| U1 | **A device is one app's**: push goes to the devices of the app the link opens, all devices without a link, none for an Ops link | A person who is both a customer and a vendor would otherwise see customer messages on Pro and the reverse; the worker opens only its own origin |
| U2 | **Preferences stay per person** (the R2-67 matrix); a device is on or off, and another can be removed from the list | The row asks for per-device subscriptions *and* R2-67's preferences; per-device kinds would be a second matrix nobody asked for |
| U3 | **Signing out ends the device** through `identity.session.revoked.v1`; an expired session does not (Q4) | The session revoked event exists; expiry has none, and a 30-day re-confirmation would need a call on every app open |
| U4 | **No re-subscription on sign-in**: a browser subscribed by someone else shows "does not get notifications" until this person turns it on (the endpoint's hash tells the page) | A shared phone must not start receiving the next person's messages unasked |
| U5 | The device's **name comes from the browser** ("Chrome on Android"), validated in the app and in Comms (60 letters, digits and plain punctuation) | A server-side guess from the user agent would be the app server's own; the name is only shown to its owner |
| U6 | **Pro's read screens**: Today, Jobs, the calendar, a project, a milestone, a quick job; network first; at most 40 for 7 days; build assets kept (80) | The row names jobs and projects; Today and the calendar are what a vendor opens on site; network first keeps them fresh |
| U7 | **Whose screens** by a keyed hash (HMAC-SHA-256) of the session cookie in `x-pro-viewer`, set by the proxy on every page but sign-in; the worker serves a kept screen only to its viewer and drops everything on another or no viewer, or on a 401 from Pro's API | The worker cannot read the httpOnly cookie; the hash names no person, cannot be turned back and is not a prefix of the token hash Identity stores (review) |
| U8 | Web and Seller Hub keep their **caching unchanged** (W6, the counter) | The row asks for offline reading in Pro only |
| U9 | The **in-app camera** is in `@brand/ui` and falls back to the camera app; web allows it on `/search/photo` only; Pro's photo picker offers both | One component for proofs and search; web's other pages keep `camera=()` |
| U10 | **Install prompt** in the signed-in frames only (web's account, Pro's frame for a business, Seller Hub's frame for a business); Not now for 30 days per app | The public site's visitors are not asked; iPhones need installing for push |
| U11 | **Shortcuts**: Pro Today, Jobs, Calendar, Money; Seller Hub Orders, Payouts, Counter (Seller Hub has no marketplace orders list page); web keeps its three | The screens each app's people open most; only pages that exist |
| U12 | Seller Hub's manifest **stays the counter's** (landscape, `start_url` `/pos`) | `seller-pos.md` §4.1; changing it is the owner's call |
| U13 | Playwright **stubs the browser's push service in the page** and delivers the push through the DevTools protocol; Comms' own send is covered by its integration tests | A headless browser reaches no real push service, and Comms accepts only real push service endpoints (SVC-15) |
| U14 | The reserved core-api `0130` and identity `0012` migrations are **unused**; only Comms' `0010` is | Nothing in core-api or Identity changes |
| U15 | Only templates that already have a `push` channel push (11 of the seeds); none is added here | Adding push to more templates is template content, not this task's plumbing |

## 1. Purpose and boundary

D20: there are no store apps. Web (the customer site and store), Pro (vendors) and Seller Hub (sellers) are installable PWAs, and R3 makes them behave like apps: notifications on the phone's lock screen that open the exact screen, on Android and on iPhones where the app is installed on the Home Screen (iOS 16.4+ delivers web push only to installed apps); an in-app camera for proof photos and search by photo; Pro's read screens readable without a signal after a visit; an install prompt and app shortcuts.

Comms already sends web push (R1-08, `messaging.md` M6): a browser registers with the VAPID public key, Comms keeps the subscription per user and pushes `{ title, body, link }`. What was missing: any browser actually subscribing (no app called the routes), push to the right app, an end tied to signing out, and the devices on the person's screen.

It does **not**: add per-device preferences (the R2-67 matrix is per person and applies to every device, §3.3); send push from Ops (staff hear by email); cache any customer or seller page offline (web's W6 and Seller Hub's counter stand); take photos in the background or keep them anywhere but the upload that already existed.

| # | Invariant |
|---|---|
| A1 | A push subscription belongs to one person **and one app** (`web`, `pro`, `seller`), registered by a signed-in session of that person; only they list or remove it (M6, SVC-15 stand: an endpoint is a browser push service's, and another person's browser moves only with its keys) |
| A2 | A notification's push goes only to the person's devices **for the app its link opens**: a customer's message never shows on the same person's Pro, a vendor's never on web. Without a link it goes to all their devices; a link on Ops' or an unknown origin pushes to none |
| A3 | Push follows R2-67 like every channel: the person's `push` choice per kind (N1–N3, N5), the transactional fallback (N2) and quiet hours (N4); nothing per device |
| A4 | Signing out ends the device's notifications: `identity.session.revoked.v1` (logout, a device signed out on the devices page, staff revocation, suspension, removal) deletes every subscription that session registered |
| A5 | The service worker opens only its own app's pages from a notification; a link to another origin opens the app's start page instead |
| A6 | Pro keeps offline only its **read screens** (§5.2), only as the signed-in vendor's successful same-origin page responses, and drops them all when a page arrives for another session or for none, at sign-out, and after 7 days |
| A7 | The camera runs only where the page's `Permissions-Policy` allows it (Pro everywhere, as before; web only on `/search/photo`), only after the person presses a button, and stops when they close it or leave; without a camera the button falls back to the phone's camera app (a file input with `capture`) |

## 2. Data model

**`push_subscriptions`** (Comms, exists; `0010_push_devices` adds):

| Column | Type | |
|---|---|---|
| `app` | `text not null default 'web'` | `web`, `pro` or `seller`: the app whose service worker subscribed (A1, A2); existing rows (development only) read as web |
| `label` | `text null` | What the person sees in the device list, e.g. "Chrome on Android"; worked out by the browser from its user agent, at most 60 letters, digits and plain punctuation |
| `session_id` | `text null` | The Identity session that registered it (A4); rows from before have none and end only as before |

`last_used_at` (exists) is now set when a push to the subscription is accepted. An index on `session_id` serves A4. The endpoint and keys stay as they are (they identify a browser, not a person, and go with the user's data deletion).

## 3. Comms

### 3.1 Registering

`POST /v1/me/push-subscriptions` takes `app` (required) and `label` (optional) beside `endpoint` and `keys`, and records the caller's session. The keys must be a browser's (RFC 8291): `p256dh` an uncompressed point on P-256 (65 bytes) and `auth` 16 bytes, unpadded base64url, else `PUSH_KEYS_INVALID` 400; a stored pair that is not one is forgotten at send without a push. Registering asks Identity again past the introspection cache, so a session revoked a moment ago adds no device (A4). Registering the same endpoint again (the same browser, the same or a new key pair) updates its app, label and session. A different person's endpoint still moves only with the same keys (SVC-15), in the same statement.

Limits (security review, PWA-1): a person keeps at most **10 devices** (`MAX_PUSH_DEVICES` in `push-devices.ts`), across their apps; an 11th is refused with `PUSH_DEVICES_FULL` 409 until one is removed, and the same browser registering again is not another device. The count and the insert run in one transaction under a per-person advisory lock (`pg_advisory_xact_lock` on `comms.push_devices:<userId>`), so two registrations at once cannot both take the last place; a lock rather than a constraint, since a row count per person is not a constraint Postgres can hold. Registering and each removal are rate-limited to 30 an hour per person (each route counted on its own), and a send reads at most the person's 10 newest devices for the app. Registering and removing (by endpoint or by id) write an audit row in the same transaction (PWA-3): `comms.push_device.registered` / `.removed` on the subscription, with its id, app and registering session, never the endpoint. A session ending (§3.4) is the event's own record and writes none.

### 3.2 Which devices a push goes to

`pushAppOf(link, domains)` reads the link's origin against this environment's app domains: `web`, `pro` or `seller`; `ops` and anything else give none. The notifier queues the `push` channel only when the person has a device for that app (for every device when there is no link); the dispatcher sends to exactly those devices, again at each attempt (a device removed in between gets nothing). A push the push service accepts sets `last_used_at` (after the send: failing to mark it never sends it again). A device's failures count against that device's own breaker, never the push provider's, so one failing or made-up browser holds back nobody else's pushes.

### 3.3 Preferences

Unchanged rules (A3): the push box on the notifications form is the person's choice for every device. A device is in or out by being registered: the person turns notifications on or off on that device, or removes another device from the list.

### 3.4 Sessions ending

Comms consumes `identity.session.revoked.v1` (new route: `identity.session.` to Comms' queue, in `db-reset.ts` and Terraform) and deletes the subscriptions with that `session_id` in the consumer's transaction. A session that simply expires sends no event: its device keeps receiving until the person signs in again elsewhere and removes it, signs out there, or the push service drops it (Q4).

## 4. API

| Route | Auth | |
|---|---|---|
| `POST /v1/me/push-subscriptions` | signed-in user | `{ app, endpoint, keys, label? }` → 201 `{ id }`; `PUSH_ENDPOINT_NOT_ALLOWED` 400, `PUSH_SUBSCRIPTION_TAKEN` 409 (as before); `PUSH_DEVICES_FULL` 409 at 10 devices; 30 an hour per person (429 `RATE_LIMITED`) |
| `GET /v1/me/push-subscriptions` | signed-in user | New: `{ devices: [{ id, app, label, device, thisSession, createdAt, lastUsedAt }] }`, the caller's own, newest first. `device` is a hash of the endpoint (SHA-256, base64url, 22 characters), so a page can tell which row is the browser it runs in without the endpoint leaving Comms |
| `DELETE /v1/me/push-subscriptions` | signed-in user | `{ endpoint }`: this browser turning notifications off (as before); 30 an hour per person |
| `DELETE /v1/me/push-subscriptions/{id}` | signed-in user | New: remove one of the caller's own devices from the list; another person's id is `NOT_FOUND`; 30 an hour per person |
| `GET /v1/push/public-key` | public | As before |

Each app has its own `/api/push` (the session cookie is httpOnly and the CSP keeps the browser on its own origin): `GET` the public key, `POST` register (JSON, same Origin, the app's own name for `app`), `DELETE` this browser. The routes refuse other origins (403) and non-JSON (415), as Pro's and Seller Hub's other routes do, and validate the body before Comms sees it.

## 5. The service workers

### 5.1 Push (`public/sw-push.js`, the same file in the three apps)

Imported by each app's `sw.js` (`importScripts`). `push`: the payload `{ title, body, link }` (JSON; anything else shows the app's name and a generic line) becomes a notification with the app's icon, `data.link` and a tag per link, so a repeat replaces rather than stacks. `notificationclick`: the link if it is on the worker's own origin (A5), else `/`; a window already on the link is focused; another open window of the app (`includeUncontrolled`) is focused and navigated, and where the browser refuses that (a window the worker does not control) or there is none, a new one opens. `linkTarget(link)` is the one rule, a plain function the tests call.

### 5.2 Pro's offline reading (`public/sw.js`)

Pro's read screens: `/` (Today), `/jobs`, `/calendar`, `/projects/{id}`, `/projects/{id}/milestones/{mid}`, `/quick-jobs/{id}` (`READ_SCREENS` in `src/lib/offline.ts`, kept in step with the worker by a test). Their navigations go to the network first; a successful same-origin answer (200, not redirected, HTML) is kept in `pro-read-v1`, stamped with the time, at most 40 pages (the oldest go first). Without a signal the kept copy is served if it is under 7 days old, else the offline page. The build assets such pages use are kept as web keeps its own (hashed, at most 80). A read screen reached by a link (Next's RSC fetch, not a prefetch) is kept by fetching its page beside it, at most once a minute; without a signal the payload's fetch fails, Next loads the page and the worker serves the copy. A redirect (an `opaqueredirect`, e.g. to sign-in) or an error is never kept and never drops a kept screen; a server error on a read screen shows the kept copy. Every other navigation is as before: network, else the offline page. A page banner says "You are offline: this is the copy from your last visit" while the phone has no signal.

Whose pages (A6): Pro's proxy adds `x-pro-viewer` to every page response but sign-in's, a keyed hash of the session cookie (HMAC-SHA-256, 16 characters; nothing that can be turned back into the cookie, and not Identity's token hash). The worker keeps pages only with a viewer, remembers the latest viewer, serves a kept page only to the viewer it was kept for, and drops every kept page when a page arrives with another viewer or none (signed out, a revoked or expired session sent to sign-in, a new sign-in on the phone) or Pro's API answers 401. Sign-out also deletes the cache from the page, beside the outbox (R1-52 APP-4), and so does the sign-in page when it shows (Next's client-side redirect there is no page the worker sees). Daily updates still queue in IndexedDB on the page itself (`pro-app.md` Q7); the kept pages are read-only copies and their forms fail without a signal as before.

### 5.3 Web and Seller Hub

Unchanged caching (W6, the counter); they import `sw-push.js`. Seller Hub's worker is now registered from the hub's frame too (it was registered from the counter only), so the hub's pages can subscribe.

## 6. Screens

- **Notifications pages** (web `/account/notifications`, Pro and Seller Hub `/notifications`): above the preferences, "This device": a button "Get notifications on this device" (asks the browser's permission, subscribes with the public key, registers), "Stop notifications on this device" once on; the states said in words: not supported here; on an iPhone outside the installed app, "add this app to your Home Screen first" with the steps; blocked in the browser's settings. Below it, "Devices that get notifications": each device's label, app and the last notification's date, "This device" marked, with **Remove**.
- **Install prompt** (`InstallPrompt`, in the signed-in frames of the three apps): on Android/desktop Chrome after the browser offers installing (`beforeinstallprompt`), "Install {app} on this phone" with Install and Not now; on iPhone Safari, the Share → Add to Home Screen steps; never in the installed app; Not now hides it for 30 days on that browser.
- **Shortcuts** (manifests): Pro: Today, Jobs, Calendar, Money; Seller Hub: Orders, Payouts, Counter; web keeps its three. Pro and Seller Hub's manifests gain `id`.
- **Camera** (`CameraCapture`): "Use the camera" opens a viewfinder on the page (the back camera, `getUserMedia`), "Take photo" keeps a JPEG of the frame (the longer side at most 2,048 px) and hands it to the same path the file picker uses, "Close" stops the camera. Without camera access (not offered, refused, in use) it says so and opens the phone's camera app instead. In Pro's photo picker (milestone proof, snags, quick jobs, revisits, the portfolio) and web's search by photo. Web's `Permissions-Policy` allows the camera on `/search/photo` only, and the search page links there with a whole page load (a document keeps the policy it loaded with). A camera the browser grants after the component left the page is stopped at once.

## 7. Security

- Push endpoints stay a browser push service's (SVC-15) at registration and at send. The app routes check Origin and JSON, and pass only the parsed fields; `app` is set by the app, not the browser.
- Push payloads carry the template's push text and a link built from the brand's domains (`appLink`); the worker opens only its own origin (A5).
- Offline copies: per session (A6), never another person's; sign-out removes them, and so do sign-in and a 401 from Pro's API once the session is revoked elsewhere or expires; a lost phone's copies are readable only on that phone (offline, until it next reaches Pro) and are at most 7 days old. The header names no person and reveals nothing of Identity's token hash.
- Push keys are checked as a P-256 point and a 16-byte secret at registration, and a device's failures open its own breaker only, so made-up devices cannot stop pushes for everyone.
- One person cannot fill Comms with devices or make each send load an unbounded list (PWA-1): 10 devices at most, counted under a per-person lock, a per-person rate limit on registering and removing, and a send reading 10 rows at most. Each registration and removal is audited without its endpoint (PWA-3).
- The camera: allowed by `Permissions-Policy` only where used (A7); the stream stops on close and unmount; frames never leave the page except as the photo the person takes, uploaded as before.

## 8. Tests

- Comms (`push.test.ts`): registering with the app, the label and the session; the device list (own only, `thisSession`, the hash); removing by id (own only); push to the link's app only, to all without a link, to none for an Ops link; `last_used_at`; a revoked session's devices deleted, others kept; preferences (the push box off) and quiet hours hold push; unchanged SVC-15 cases. The limits (PWA-1, PWA-3): the 11th device is 409 `PUSH_DEVICES_FULL` (the same browser again still registers); the 31st registration or removal in an hour is 429, another person not held back; registering writes one audit row and a removal (by id, by endpoint) one more, without the endpoint.
- `@brand/ui` (`pwa.test.tsx`): the push switch's states (unsupported, iPhone outside the app, blocked, off → on → off), what it sends; the hash's known value; the device list; the install prompt (offered, accepted, dismissed for 30 days, iPhone steps, hidden when installed); the camera (viewfinder, capture, stop on close, fallback when refused).
- Apps: each `/api/push` (origin, media type, session, body, what reaches Comms); the workers (`sw-push.js` shows a deep-linked notification and opens only its own origin; Pro's worker keeps read screens only, serves them offline, drops them for another viewer or none, expires them); manifests (shortcuts); the proxy's viewer header and matchers; web's camera policy on `/search/photo` only.
- Playwright (`apps/pro/e2e/pwa.spec.ts`): a vendor turns on notifications (the browser's push service stubbed in the page; the subscription reaches Comms and lists as this device), a push delivered to the service worker shows a notification deep-linked to a project, and the link opens it; after visiting Jobs and a project, both open with the phone offline, and a screen not visited shows the offline page; axe on the pages. Web's and Seller Hub's `notifications.spec.ts`: the page offers this device and lists none yet, with axe.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Per-device preferences (kinds per phone)? | **No**: the R2-67 matrix applies to every device (A3); a device is on or off |
| Q2 | Push from Ops for staff? | **No**: staff hear by email (lists); Ops has no push |
| Q3 | Offline reading in web or Seller Hub? | **No**: W6 and the counter stand; Pro only (the row) |
| Q4 | A device after its session expires without signing out | Keeps receiving until removed, signed out elsewhere or dropped by the push service; Identity sends no event on expiry |
| Q5 | How long Pro keeps an offline page | **7 days**, at most 40 pages |
