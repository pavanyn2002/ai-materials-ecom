# Own-photo visualiser and AR — design

| | |
|---|---|
| **Status** | v1.0, 2026-10-25: built (R3-04) against the defaults in §9 |
| **Plan task** | R3-04 |
| **Inputs** | R3 plan §5 row R3-04 and W4 (segmentation provider behind an interface with a mock, manual marking always available, the room photo private and deleted after 30 days unless saved to a board, AR through WebXR `immersive-ar` with hit-testing, offered only where supported); PRD §5.1 ("I can't visualise it"), §14.3 (Python allowed for ML workers), §16 (privacy); `room-visualiser.md` (R2-11: the renderer, surfaces V2, the repeat V5, the image relay); `media.md` (purposes, signed reads, the sweep); `client-boards.md` and `storefront.md` (boards); `configuration.md` §10 S3 (retention settings); `data-rights.md` §6 |
| **Deployable** | `services/core-api`: Media purpose `room_photo` and its retention setting, new module `rooms` (migration `0125_own_rooms`), the event `media.segmentation.requested.v1`; `services/workers`: the segmentation job and provider; `apps/web`: the own-photo panel in the visualiser, the private photo relay, the AR preview |

---

## 1. Purpose and boundary

A signed-in customer uses **a photo of their own room** in the room visualiser: they take or choose a photo, a **segmentation provider** may find the floor and the wall behind it, and they **mark the floor's four corners by hand** (or keep what was found) and give its real width and depth. The marked floor is the photo's **perspective** (the homography from its corners to the real rectangle) and its sizes are the **scale**, so the R2-11 renderer lays a product at its real size, exactly as on a preset room. The room, as laid, is **saved to one of their boards** with the laid products; saved, its photo is kept, otherwise it is deleted 30 days after upload. On a phone whose browser supports WebXR `immersive-ar`, the floor's product can also be laid on the real floor in **AR**.

It does **not**: render on a server (U10 stands); let anyone but the owner see the photo (not staff, not the client of a client board, not a service other than the workers job that reads its EXIF-free variant); mask furniture standing on the floor (the product is laid over it; §9 Q3); measure the room from the photo (the customer gives the floor's size); keep a picture of the laid room.

| # | Invariant |
|---|---|
| R1 | A room photo (`room_photo`) is the uploader's alone: Media signs uploads for a person for themselves only, reads it only to its owner (no `media:read` staff, organisation or service read, as for data exports), as short-lived signed links to its EXIF-free variants; the room routes answer only its owner (404 otherwise); web's relay passes it on only for the signed-in owner, `cache-control: private, no-store` |
| R2 | A room photo is deleted `privacy.retention.room_photos_days` (30) after upload unless its room is saved to a board: saving clears the photo's expiry; a board deleted puts its rooms' photos back on their upload's end; the retention job (rooms' `sweep`, on the injected clock) deletes unsaved rooms past their end with their photos, and Media's sweep deletes any photo past its expiry |
| R3 | A room's marked surfaces are V2's (room-visualiser.md) with **exactly one floor**; a layout is kept only on surfaces the room still has |
| R4 | Surface finding is asked once, after the photo is processed (`waiting → requested`, under the row's lock in the transaction that queues the job), answered once (`requested → found · none`); only usable found surfaces (four corners inside, convex, clockwise, ≥ 0.5% of the photo) are kept; the provider reads only the photo's medium variant (`private/room_photo/…medium.webp`) |
| R5 | A save names the owner's own board and a layout of the room's own surfaces (one product each); the laid products go on the board too (those it refuses are reported, not lost) |
| R6 | A person keeps at most 20 rooms at once |
| R7 | AR is offered only where `navigator.xr.isSessionSupported('immersive-ar')` answers true; anywhere else (and on any failure) the page says so in a sentence and the photo visualiser stays the way |

## 2. Data model

**Media purpose `room_photo`** (media.md §2.1): jpeg, png, webp, heic; 15 MB; private; retention **30 days**, read from the register at upload and kept as the expiry; variants (thumb, medium: EXIF-free, ≤ 1,280 px); uploaded by a person for themselves only; read by its owner alone.

**`own_rooms`** (`orm_…`, module `rooms`, migration `0125_own_rooms`): `owner_id` (the user), `media_id` (unique: one room a photo), `segmentation` (`waiting` · `requested` · `found` · `none`), `found` (jsonb: `{ kind, corners }[]`, no sizes), `surfaces` (jsonb: V2 surfaces, the customer's), `layout` (jsonb: `{ surfaceKey, productSlug, sku }[]`, as saved), `board_id` and `saved_at` (both null or both set), `retain_until` (the photo's end from its upload), timestamps. Indexes: owner and time; board; unsaved by `retain_until` (the retention job). No personal data beyond the owner's id; the photo stays in Media.

**Setting** `privacy.retention.room_photos_days` (configuration.md §10 S3): int 1–90, default 30, immediate, two people, `config:manage`, group "Privacy › Retention".

## 3. State machines

Surface finding (`segmentationMachine`): `waiting → requested` (the photo's variants recorded; Media's hook, or the room's creation when the photo was already processed, or the retention job's re-check of a room waiting over 5 minutes), `requested → found` (usable surfaces answered) or `requested → none` (none). A later answer changes nothing.

A room: made (`own_room.created`), marked (`own_room.marked`, replaces the surfaces), saved (`own_room.saved`, board and layout set), unsaved by its board's deletion, deleted by its owner (`own_room.deleted`) or by the retention job. Every owner's change is audited in its transaction with ids and counts only.

## 4. API

| Route | Auth | |
|---|---|---|
| `POST /v1/me/rooms` | user | `{ mediaId }`: one of the person's own room photos → the room (201; 200 with the same room for the same photo). `MEDIA_UNKNOWN` (422), `ROOMS_FULL` (409) |
| `GET /v1/me/rooms?boardId=` | user | The person's rooms, newest first; those saved to the board when given |
| `GET /v1/me/rooms/:roomId` | user | `{ id, mediaId, photo { ready, thumbUrl, mediumUrl }, segmentation, found[], surfaces[], layout[], boardId, savedAt, expiresAt, createdAt }`; the links are signed for five minutes; `expiresAt` null while saved |
| `PUT /v1/me/rooms/:roomId/surfaces` | user | `{ surfaces }` (1–6): R3, else `SURFACES_INVALID` (422, `problems[]`) |
| `POST /v1/me/rooms/:roomId/save` | user | `{ boardId, layout }`: R5 → `{ room, added, skipped[] }`. `ROOM_NOT_MARKED` (409), `LAYOUT_INVALID` (422), `BOARD_UNKNOWN` (422) |
| `DELETE /v1/me/rooms/:roomId` | user | Deletes the photo, then the room (204) |
| `POST /internal/rooms/:roomId/surfaces` | service, `media:process` | `{ surfaces: { kind, corners }[] }` from workers (204; 404 for a room gone) |

Writes are limited to 120 an hour a person. Someone else's room answers 404 on every route. No public route; no new permission (workers already holds `media:process`).

## 5. Events, the job and the browser

**Event** `media.segmentation.requested.v1` `{ roomId, mediaId, imageKey }` (ids and a key with no user data), queued by Media in the rooms' transaction; the `media.` prefix already routes it to the media-jobs queue locally.

**Workers** (`segmentation.ts`): reads the medium variant (refusing any other key), runs the `Segmenter` (`SEGMENTATION_PROVIDER`: `mock` locally, `off` by default and in production until one is procured; the mock is refused in production), and posts what it found; a 404 (room deleted) is done; a failed read throws, so the queue retries and then dead-letters. **The mock** answers, for any photo, a floor as the lower part of the frame in perspective and the back wall standing on its far edge, deterministic for the photo's size.

**Web** (`components/storefront/own-room.tsx`, `lib/visualiser/own-room.ts`):

- The visualiser offers "Use a photo of your room" to a signed-in customer (a guest is told to sign in); it opens on its own when there is no preset room. Two inputs: "Take a photo" (`capture="environment"`, the phone's camera) and "Choose a photo".
- The photo goes up through web's own upload route (`/api/uploads?purpose=room_photo`), then the room is made; the page asks every 1.5 s until the photo is processed and its surfaces found.
- **Marking:** the photo is a button; each tap marks a corner, in any order (`orderCorners` puts them far-left, far-right, near-right, near-left); a found floor starts the marking; four number pairs (percentages) mark it without a pointer. The floor's width and depth are typed in millimetres; a found wall can be laid too, as wide as the floor's far edge and as tall as typed (2,700 mm to start). Problems are said before anything is sent.
- Marked, the room is a scene (`own: true`) the R2-11 renderer draws: its photo through the **private relay** `/api/visualiser/own/:roomId` (web's server reads the room as the customer and passes on the medium variant's bytes, `private, no-store`), the products laid as on any room.
- **Saving** posts `saveOwnRoom`: the room as shown, to a chosen or new board; the page returns with `?board=room_saved`. A board's page shows its saved rooms first, laid as saved. "Delete this photo" deletes at once.
- **AR** (`components/storefront/ar-preview.tsx`, `lib/visualiser/ar.ts`): when the floor shows a product's image texture and the browser supports `immersive-ar`, "See it on your floor in AR" starts a session with hit-testing (and a DOM overlay where offered): a reticle patch follows the floor and a tap places a two-metre square of the product, its texture repeating at the real size (WebGL2, the texture through the site's relay). Web's `Permissions-Policy` allows `xr-spatial-tracking` on its own origin.

## 6. Calls to other modules

Rooms → **Media** (ports in `app.ts`): `roomPhotos` (owned, live, ready, expiry), `roomPhotoLinks` (signed variant links), `requestSegmentation` (in the rooms' transaction), `keepRoomPhotos` (expiry null or back to the upload's end, within a transaction when given), `deleteRoomPhotos`. Media → rooms: its `onVariantsRecorded` hook (beside listings') calls `rooms.photoReady`. Rooms → **Boards**: `get` (the board is the owner's) and `addItem` (the laid products). Boards → rooms: `onRemoved` in the board's deleting transaction (`rooms.boardRemoved`). **Data rights**: `core-api.rooms` exports and erases the rooms; Media's part deletes the photos (`room_photo` joins its deleted purposes).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| No provider configured (`off`), or it fails | Nothing found (`none`), or the job dead-letters; the customer marks by hand, which never waits on it |
| The provider answers after the customer marked | Recorded in `found`; the marks stand |
| Media records the variants before the room exists | The room's creation asks; a room left waiting (the hook failed) is asked again by the retention job after 5 minutes |
| The photo is slow to process | The page keeps asking for 90 s, then says to reopen in a minute |
| A board with saved rooms is deleted | In its transaction the rooms are unsaved and their photos put back on the upload's end; one past it goes at the next sweep |
| The room is deleted while workers runs | The internal route answers 404; workers takes it as done |
| The provider answers something core-api would refuse | Workers posts only surfaces of a known kind with four corners inside the photo, at most 20; core-api then keeps the usable ones |
| A board is deleted while a room is being saved to it | The save holds the board in its transaction: the deletion waits and then unsaves the room, or has happened and the save answers `BOARD_UNKNOWN` |
| A room is saved after its end, unsaved | 404, as the retention job deletes it (its photo may already be gone); the job deletes under the room's lock, so a save waits and finds it gone |
| The same photo is made a room twice at once | One owner's new rooms are made in turn (an advisory lock): one room, and the limit of 20 holds |
| A laid product is no longer on sale at saving | The room is saved; the product is reported (`room_saved_partly`) |
| WebXR missing or refused, or the session fails | A sentence instead of the button, or "AR could not start"; nothing else changes |
| Someone guesses a room id | 404 from core-api and from the relay; the photo's links are signed for five minutes and only the owner receives them |

## 8. Tests

- **Pure (core-api, `own-room-rules.test.ts`):** one floor and V2 (R3); usable found surfaces (R4); the segmentation machine; layouts (R5).
- **Integration (core-api, `own-rooms.test.ts`, the plan's verify at the API):** the photo uploaded only for oneself; read with signed variant links by its owner and 404 for another customer and for staff with `media:read`, and every room route 404 to others (R1); the 30-day expiry from the register; segmentation asked once after processing (event with the medium key), its answer recorded once, 403 for a customer, 404 for a room gone; asked at once for a processed photo; re-asked by the job; marks refused without exactly one floor; the room limit; saving with the product added, the photo's expiry cleared, another's board refused; **deletion on schedule** by the retention job on the fake clock (a day short keeps it; past the end, photo objects and room gone), a saved room kept until its board is deleted, then gone; the owner's delete; data rights export and erasure. `module-boundaries.test.ts` holds (rooms reach Media and Boards through ports).
- **Workers (`segmentation.test.ts`):** the mock's surfaces deterministic, inside, clockwise, the wall on the floor's far edge; config (the mock never in production); the job reads only a room photo's medium variant, records what it found, leaves other events to the media job, throws on a failed read.
- **Web (`own-room.test.tsx`):** taps in any order ordered; problems before sending; **a hand-marked 4 × 3 m floor lays a 600 mm tile 6.67 across, 5 down**; the found wall; AR offered only when supported and the patch at real size; the upload route's purpose; the relay private and 404 to anyone else; the visualiser opening for a signed-in customer without a preset room, a saved room laid as saved and its save form, the panel's labels. `visualiser.test.tsx` keeps R2-11's.
- **Playwright (`apps/web/e2e/own-room.spec.ts`, the plan's verify):** upload a fixture photo on a tile's page, start the corners again and tap the floor's four corners, give 4000 × 3000 mm, see the tile 6.67 across drawn; the relay answers the owner (`private, no-store`) and 404s a second customer; Media 404s the second customer and staff; save to a new board (the room as laid, the tile on the board, no expiry); the board shows the room laid again; axe on the marking and the laid room.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Which segmentation provider in production | **None yet (`off`)**: a hosted model or a Python ML worker (PRD §14.3) behind `Segmenter`, procured by the owner; until then customers mark by hand, which always works |
| Q2 | How the real scale is known | **The customer types the floor's width and depth.** A photo alone does not give metres; a found wall takes the floor's width and a typed height |
| Q3 | Furniture on the floor | **Laid over** (no mask), as R2-11's Q3; a mask from the provider is a later step |
| Q4 | Retention | **30 days from upload unless saved**, a register setting (1–90 days, two people); saved photos are kept while on a board |
| Q5 | Guests | **Sign-in needed**: the photo is a private Media object owned by a person, and saving needs an account board |
| Q6 | What AR shows | **A two-metre square of the floor's product** at its real size, placed by a tap on the floor found by hit-testing; walls and the customer's photo are not part of AR |
| Q7 | Client boards | **A saved room is not shown to the board's client**: the photo is the owner's alone (R1) |

### Decisions taken unattended

- The rooms live in a new core-api module `rooms` (not Catalogue, whose scenes are public Ops data, nor Boards, which is product lists); it reaches Media and Boards through ports.
- Workers posts with its existing `media:process` permission; no new permission or service client change.
- The event is named `media.segmentation.requested.v1` and queued by Media, so it rides the existing `media.` route to the media-jobs queue.
- Saving the room also saves the laid products on the board, so the board's visualiser can lay them again.
- The default provider is `off` everywhere but the local stack (`mock` in `scripts/db-reset.ts`).

## Built

- Migration `0125_own_rooms` (made against `0120` as `0126`, renumbered and re-chained on `0124` in batch 25b).
- Media: purpose `room_photo`, owner-only reads, `privacy.retention.room_photos_days`, the room lookups; data rights delete room photos.
- core-api module `rooms` (routes, service, rules, retention job in `server.ts`, data-rights part); Boards' `onRemoved` hook.
- Workers: `segmentation.ts` (interface, mock, off) on the media queue.
- Web: the own-photo panel, the private relay, the save action, a board's saved rooms, the AR preview, `xr-spatial-tracking=(self)`.
