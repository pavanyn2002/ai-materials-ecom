# Logo slots

Drop the company's images here under these names. An empty slot keeps the image already in the
tree (the placeholder's, as shipped): `pnpm kit:check` warns, and `--production` refuses it.

| File | What it must be | Copied to |
|---|---|---|
| `logo.png` | The logo with the name, PNG, wider than tall, at least 480 px wide | `packages/brand-config/assets/` |
| `logo-mark.png` | The mark alone, PNG, square, at least 512 px | `packages/brand-config/assets/` |
| `icon-512.png` | The app icon, PNG, 512 × 512 px | `packages/brand-config/assets/`, each app's `public/` |
| `icon-192.png` | The app icon, PNG, 192 × 192 px | each app's `public/` |
| `apple-touch-icon.png` | The home-screen icon, PNG, 180 × 180 px | `apps/web/public/` |
| `favicon.ico` | The browser tab icon, an `.ico` file with 16 and 32 px images | `packages/brand-config/assets/`, each app's `public/` |

An app the product does not have (Pro in Materials, Seller Hub in Projects) is skipped. Images are
checked by their headers only; prepare the sizes before dropping them in. Logos shown inside the
apps at run time are not configurable in this release.
