# Room visualiser (preset rooms) — design

| | |
|---|---|
| **Status** | v1.1, 2026-10-23: built (R2-11) against the defaults in §9; v1.1 adds the review's fixes (what a save posts, Ops' pre-save check, Q9, Q10); v1.2 draws through the site's image relay (§6, Q6) |
| **Plan task** | R2-11 |
| **Inputs** | R2 plan §6 row R2-11 and decision U10 (ADR-0024: rendered in the browser from tileable textures at their real size, no server rendering); PRD §5.1 ("I can't visualise it": a tile or laminate on a preset room), the R2/R3 split (own photo and AR are R3); `catalogue.md` (products, variants, I8 audit); `media.md` §2.1 (purposes, public catalogue images, variants); `storefront.md` §4 and `client-boards.md` (moodboards, the save-to-board action, SF7 guest boards); `style-quiz.md` (Ops-managed public photos, the pattern this follows); `@platform/contracts/rooms` (the room vocabulary) |
| **Deployable** | `services/core-api` module `catalogue` (scenes and textures; migration `0113_room_visualiser`) and `media` (purpose `product_texture`); `apps/ops` (scenes, a product's textures); `apps/web` (the visualiser on the product page and the board) |

---

## 1. Purpose and boundary

A shopper choosing a floor tile, a laminate, a wallpaper or a paint colour sees it **laid in a room** before buying. Ops keep a few **preset room scenes**: a photo of an empty room with its floor and walls marked, each by its four corners on the photo and its real size in millimetres. Ops give a product (or one variant) a **texture**: a tileable image with the real size of one repeat, or a paint colour. On the product page and on a board the visualiser lays the product on a surface **at its real scale** (a 600 mm tile on a 4 m floor repeats 6.67 times across), lets the shopper lay other products on other surfaces and switch between them, and saves the one in view to a board through the existing save-to-board action.

Rendering is **in the browser** (U10): a 2D canvas, a homography per surface from its four corners, the texture repeated by the surface's real size over the texture's real size, mip-mapped so far tiles do not shimmer, and the photo's own light and shade kept on the new surface. Nothing is rendered or stored on a server; a layout is not saved (only the product, to a board).

It does **not**: take the shopper's own photo, or do AR (R3: built in `own-photo-visualiser.md`, which reuses this renderer); mask furniture in front of a surface (preset rooms are photographed with their marked surfaces clear, §9 Q3); light a surface by a model of the room (only the photo's shading is kept); price or stock anything (the product page and the board do); render on the server or keep an image of a layout.

| # | Invariant |
|---|---|
| V1 | A scene is **active** only with a ready public `catalogue_image` photo and 1–6 valid surfaces (V2). Only active scenes are public, in Ops' order |
| V2 | A surface has a key unique in its scene, a label, a kind (`floor`, `wall`), the materials it takes (from its kind's list: floors take tile and laminate; walls take tile, laminate, wallpaper and paint), four corners as fractions of the photo (0–1) in the order top-left, top-right, bottom-right, bottom-left of the real surface, forming a convex, screen-clockwise quadrilateral of at least 0.5% of the photo, and a real width and height of 500–30,000 mm |
| V3 | A texture belongs to one product, for the whole product or for one of its variants (at most one of each). It is either a paint colour (`#rrggbb`, no image, no size) or an image with the real size of one repeat (20–5,000 mm each way); the image is a platform-owned `product_texture` (public, uploaded by staff with `catalogue:manage`) |
| V4 | The public textures read shows only active products in live categories, a variant's texture only for an active variant, and an image texture only once Media has it ready |
| V5 | The scale is the product's: a surface of `W × H` mm shows a texture of `w × h` mm `W / w` times across and `H / h` times down, whatever the photo's resolution |
| V6 | Every Ops change (a scene made, changed, activated or retired; a texture set or removed) is audited in its transaction, with the actor and ids, never a person's data |
| V7 | The product page's LCP is unchanged: the visualiser's code, the scene photos and the textures load only when the shopper opens it; the page renders only a button and a few hundred bytes of scene and texture facts |

## 2. Data model

**`catalogue_room_scenes`** (`vsc_…`): `name` (2–80), `room` (one of `ROOM_TAGS` in `@platform/contracts/rooms`), `image_id` (the photo: a public `catalogue_image`), `surfaces` (jsonb, ordered, 0–6 while a draft; drawn in this order, so a later surface covers an earlier one where they meet), `status` (`draft` · `active` · `retired`), `position` (0–10,000; the public order, then the name), `created_by`, timestamps. Index (`status`, `position`). CHECKs on the name, status, position and the surfaces' count; the surfaces' shape is V2's rule in `catalogue/visualiser-rules.ts`, checked on every write.

A surface: `{ key, label, kind, materials[], corners: [[x, y] × 4], widthMm, heightMm }`. Corners are fractions of the photo's width and height (four decimals), so the photo can be re-encoded or resized by Media without changing them.

**`catalogue_product_textures`** (`ptx_…`): `product_id` (FK), `variant_id` (FK, null for the whole product), `material` (`tile` · `laminate` · `wallpaper` · `paint`), `media_id` (a `product_texture`, null for paint), `colour` (`#rrggbb`, paint only), `width_mm`, `height_mm` (an image's repeat; null for paint), `created_by`, `updated_by`, timestamps. Unique (`product_id`) where `variant_id` is null; unique (`variant_id`) where it is not. CHECK V3's shape.

**Media purpose `product_texture`**: jpeg, png, webp; 10 MB; public; kept; variants (thumb for swatches, medium for the canvas: EXIF-free and at most 1,280 px); staff with `catalogue:manage` upload it. Added to `media.md` §2.1's table by this task.

No personal data in either table.

## 3. State machines

A scene: `draft → active` (V1 checked), `draft → retired`, `active → retired`, `retired → active` (V1 checked again). An invalid move is 409 `INVALID_TRANSITION`. Editing is allowed in any state; an active scene's edit must keep V1 (`SCENE_INVALID`). A texture has no states: it is set (replacing the one before) or removed.

## 4. API

| Route | Auth | |
|---|---|---|
| `GET /v1/catalogue/visualiser/scenes` | public | Active scenes with a ready photo: `{ id, name, room, image { url, thumb, medium }, surfaces[] }` |
| `GET /v1/catalogue/visualiser/textures?product=<slug>…` | public | Up to 24 slugs: for each active product in a live category, `{ id, slug, title, brand, textures[] }`, each texture `{ variantId, sku, material, colour, image, widthMm, heightMm }` (V4). Unknown or hidden slugs are left out |
| `GET /admin/catalogue/visualiser/scenes`, `GET …/:id` | `catalogue:read` | With the photo's URL once ready |
| `POST /admin/catalogue/visualiser/scenes` | `catalogue:manage` | `{ name, room, imageId, position?, surfaces? }` → a draft (201) |
| `PUT /admin/catalogue/visualiser/scenes/:id` | `catalogue:manage` | The same body; V2 always, V1 when active |
| `POST /admin/catalogue/visualiser/scenes/:id/status` | `catalogue:manage` | `{ status }` (§3) |
| `GET /admin/catalogue/products/:id/textures` | `catalogue:read` | The product's textures, with each image's URL |
| `PUT /admin/catalogue/products/:id/textures` | `catalogue:manage` | `{ variantId?, material, mediaId?, colour?, widthMm?, heightMm? }`: sets the product's (or the variant's) texture |
| `DELETE /admin/catalogue/products/:id/textures/:textureId` | `catalogue:manage` | 204 |

Errors: `SCENE_INVALID` (422, with `problems[]` as `{ field, code, message }`), `SCENE_PHOTO_NOT_READY` (409), `MEDIA_UNKNOWN` (422: not a platform catalogue image or texture), `TEXTURE_INVALID` (422), `VARIANT_UNKNOWN` (422: not this product's), `NOT_FOUND`. The two public routes join `public-operations.json`.

## 5. Rules (pure)

- **Core-api** (`catalogue/visualiser-rules.ts`): V2's checks as problems per field; the quadrilateral's area by the shoelace formula; convex and screen-clockwise when every cross product of consecutive edges is positive (image y points down); V3's shape.
- **Web** (`apps/web/src/lib/visualiser/`): `homography.ts` maps the unit square to the four corners (Heckbert's square-to-quad) and inverts it; `render.ts` paints a surface pixel by pixel on an `ImageData`: for each pixel inside the quad, `(u, v)` from the inverse homography, texture coordinates `(u · W / w, v · H / h)` repeated, sampled bilinearly from the mip level matching the pixel's footprint, multiplied by the photo's shading there (its luminance over the surface's mean, half strength, clamped 0.35–1.5); paint is a flat colour shaded the same way. `scene.ts` holds what may go where (a surface's materials), the repeat (V5), which texture a product shows (the chosen variant's, else the product's) and the layout (one product per surface).
- **The room as it opens** (web, `scene.ts` `fillLayout`): each product, the product page's own first and then in the board's order, goes on the first empty surface that takes its texture, so a board's tile and wallpaper both show.
- **What a save posts** (web, `scene.ts`): the product on the surface the shopper last changed while the room still shows it there, else the first product the room shows; never one taken off or left in another room. Its SKU is the variant shown when that variant has its own texture, else the SKU the product page (its chosen variant) or the board item asked for, so laying a variant without a look of its own still saves that variant.
- **Ops' check before a save** (`apps/ops/src/lib/visualiser.ts`): V2 as core-api checks it (convex and clockwise, at least 0.5% of the photo, sizes, materials, keys), each problem naming its surface; a save core-api refuses answers the scene's form with its problems by surface, so the marking stays on the page.

## 6. Calls to other modules and providers

- **Media** (ports wired in `app.ts`): `publicImages` (the scene photo; as for products) and the new `publicTextures` (platform `product_texture` objects with their public URLs once ready). A file a module takes is no longer swept as untaken (R1-52), as for catalogue images.
- **Boards**: none from core-api. The web's visualiser posts the existing `saveToBoard` server action (the account's board, or the guest board on this device, SF7).
- **Web**: the product page reads the scenes (cached a minute) and its own product's textures; the board page reads the textures of the board's products in one call. Both pass them to a small client launcher; the visualiser itself is a lazily imported client module, fetched on the first click. The canvas reads photos and textures through the site's own **image relay** (`/api/visualiser/rooms/:sceneId`, `/api/visualiser/textures/:slug?sku=`): web's server looks the image up in Catalogue's public read (an active scene's photo; a product on sale's texture, by its variant or its own) and passes Media's bytes on, an image of at most 10 MB, cached five minutes. The browser never names a URL (no open proxy), and as the images come from the site's origin, the page's CSP (`img-src 'self' … https:`) and the canvas (no CORS, so never tainted) take them in every environment, a local `http:` bucket included. A failed draw sets `data-reason` on the stage (`photo`, `texture`, `tainted`, `canvas`, `unknown`).

## 7. Failure modes

| Case | Behaviour |
|---|---|
| core-api down or slow on the product page | No scenes or textures read: the button is not shown; the page is otherwise unchanged |
| A scene photo or texture fails to load (the relay answers 404 or 502), or the canvas cannot be read | The visualiser says it cannot show the room now and offers the other scenes, with the reason on the stage (`data-reason`); nothing else breaks |
| A texture image not processed yet | Left out of the public read (V4); Ops see "processing" |
| Ops retire a scene while a shopper has it open | The open visualiser keeps it until reload; the next read leaves it out |
| Two Ops staff edit a scene at once | The row is locked per write; the last save wins; both are audited |
| A texture set for a variant later discontinued | Not shown (V4); the product's own texture still is |
| A product on a board is no longer on sale | Not offered in the board's visualiser (V4) |
| Reduced motion | No transition on opening or redrawing |

## 8. Tests

- **Pure (core-api):** every V2 problem (count, keys, kinds' materials, corners outside, concave, anticlockwise, too small, sizes); V3's shapes.
- **Pure (web):** the homography maps the corners and the centre of a square onto a quad and inverts back; repeats follow the sizes (V5); painting fills only inside the quad, repeats a checkered texture at the expected period on a flat surface, keeps shading, picks coarser mips for distant pixels; the scene rules (materials per surface, the variant's texture before the product's, one product per surface); the loaders parse and drop malformed answers. The launcher and the visualiser render accessible markup (labels, the scale on each surface).
- **Pure (Ops):** the scene and texture forms read as core-api takes them; corner editing; labels.
- **Integration (core-api):** permissions and audit on every admin route; V1 on activation (photo ready, surfaces); public scenes only active and ready, in order; textures' V3 and V4 (draft product, discontinued variant, image not ready); a variant of another product refused; the `product_texture` purpose's uploaders.
- **Playwright (the plan's verify, `apps/web/e2e/visualiser.spec.ts`):** Ops data through the admin API (a scene with a floor and a wall; a 600 mm tile, a 300 mm tile and a wallpaper). The product page's LCP element is the gallery and no canvas exists before the button; the visualiser opens, lays the tile on the floor (6.67 across on a 4 m floor), switches the floor to the 300 mm tile through its variant (13.33 across), and saves to a new board. The board's visualiser places both products, the tile on the floor and the wallpaper on the wall, and saves the wallpaper to the board. Axe finds no serious violation in the open visualiser.

## 9. Open questions

| # | Question | Default built |
|---|---|---|
| Q1 | Who owns scenes and textures | **Catalogue** (the same team and permission as products, collections and style photos: `catalogue:manage`); Media only stores the files |
| Q2 | Which materials go on which surface | **Floors: tile, laminate. Walls: tile, laminate, wallpaper, paint.** Each surface may narrow its kind's list; a code change widens it |
| Q3 | Furniture in front of a surface | **No masks in R2:** Ops mark only surfaces that are clear in the photo (empty or staged rooms); a mask layer comes with R3's own photos |
| Q4 | A texture per variant or per product | **Both:** the product's by default; a variant (a colour of a tile) may have its own, which wins when that variant is chosen |
| Q5 | How realistic the render is | **Shading kept from the photo** at half strength; no reflections, grout lines beyond what the texture shows, or edge anti-aliasing |
| Q6 | How the canvas reads Media's images | **Through web's image relay** (§6), not from the bucket's origin: the first gate failed because the production CSP blocks the local `http:` bucket, and a direct read would also need CORS on the bucket in AWS. The relay needs neither; it costs web a pass-through of a few hundred KB per opened room, cached five minutes by the browser and any CDN in front of web |
| Q7 | Saving a layout | **Not saved:** the save action saves the product in view to a board (the plan's verify); a saved layout ("room boards") would be a new board item kind (R3) |
| Q8 | Where the visualiser shows | **The product page** of a product with a texture (its variants switch the product), **the account's boards** and **the guest board** (any of the board's products with a texture) |
| Q9 | Rendering on the main thread | **Built on the main thread:** a surface is painted pixel by pixel on the CPU (a 1,280 px photo, tens of milliseconds a surface on a laptop), which can delay the next interaction on a low-end phone (INP). **Follow-up:** move `paintSurface` and `mipChain` into a Web Worker with an `OffscreenCanvas` (the pure functions move as they are), or to WebGL, once INP on the product page is measured |
| Q10 | Corners marked in another order | The order is the surface's orientation: marking them rotated (starting at another corner) rotates the texture, and mirrored order is refused (not clockwise). **Built:** the editor tags the chosen surface's corners TL, TR, BR, BL on the photo and names them in its fields |

## Built

- Migration `0113_room_visualiser` (numbered after `0111`/`0112` on another branch; its snapshot was made against `0110` and is rebased at merge).
- Media purpose `product_texture`; Ops' upload route takes it with `catalogue:manage`.
- Ops: Catalogue → Room scenes (list, add, the corner editor, activate and retire) and a "Visualiser texture" card on each product.
- Web: the "See it in a room" button on the product page and on boards; the visualiser is fetched on the first click.
- Web: the image relay `/api/visualiser/rooms/:sceneId` and `/api/visualiser/textures/:slug` (v1.2), after the first batch gate's web e2e found the canvas's direct reads of the local `http://localhost:4566` bucket blocked by the production CSP (`img-src 'self' data: https:`).
