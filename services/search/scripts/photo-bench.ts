// `pnpm --filter @svc/search bench:photo` (R2-12's verify, docs/design/visual-search.md §8): times
// photo searches against a running Search (SEARCH_URL, the local stack's by default) on whatever
// catalogue it holds. It takes the listed products' own images, warms up with five searches, then
// sends 50 and checks the p95 against the 300 ms budget; it also says how often a product's own
// photo found it first. Each search comes from its own address, so the per-client limit is not
// what is measured. Exits 1 over budget or when nothing is listed with a photo.
export {};

const SEARCH = (process.env.SEARCH_URL ?? 'http://localhost:4006').replace(/\/+$/, '');
const RUNS = Number(process.env.PHOTO_BENCH_RUNS ?? 50);
const WARM_UP = 5;
const BUDGET_MS = 300;
const MAX_PHOTOS = 20;

interface Hit {
  id: string;
  image: { url: string; medium: string | null } | null;
}

const percentile = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0;

/** Up to 20 listed products with a photo, and their photos' bytes. */
async function photos(): Promise<{ id: string; bytes: Uint8Array; type: string }[]> {
  const res = await fetch(`${SEARCH}/v1/search/products?size=48`);
  if (!res.ok) throw new Error(`search answered HTTP ${res.status}`);
  const hits = ((await res.json()) as { hits: Hit[] }).hits.filter((hit) => hit.image);
  const out: { id: string; bytes: Uint8Array; type: string }[] = [];
  for (const hit of hits.slice(0, MAX_PHOTOS)) {
    const image = await fetch(hit.image!.medium ?? hit.image!.url);
    if (!image.ok) continue;
    const type = (image.headers.get('content-type') ?? 'image/webp').split(';')[0]!.trim();
    out.push({ id: hit.id, bytes: new Uint8Array(await image.arrayBuffer()), type });
  }
  return out;
}

let sent = 0;
async function byPhoto(photo: { bytes: Uint8Array; type: string }) {
  sent += 1;
  const started = performance.now();
  const res = await fetch(`${SEARCH}/v1/search/products/by-photo`, {
    method: 'POST',
    headers: {
      'content-type': photo.type,
      // Search believes the address from a private hop, as from web's server.
      'x-forwarded-for': `10.77.${(sent >> 8) & 255}.${sent & 255}`,
    },
    body: Buffer.from(photo.bytes),
  });
  const body = (await res.json()) as { hits?: { id: string }[] };
  const ms = performance.now() - started;
  if (!res.ok) throw new Error(`photo search answered HTTP ${res.status}: ${JSON.stringify(body)}`);
  return { ms, first: body.hits?.[0]?.id };
}

const all = await photos();
if (all.length === 0) {
  process.stderr.write('Nothing is listed with a photo: run the smoke suite or seed products.\n');
  process.exit(1);
}
for (let i = 0; i < WARM_UP; i += 1) await byPhoto(all[i % all.length]!);
const times: number[] = [];
let firsts = 0;
for (let i = 0; i < RUNS; i += 1) {
  const photo = all[i % all.length]!;
  const { ms, first } = await byPhoto(photo);
  times.push(ms);
  if (first === photo.id) firsts += 1;
}
times.sort((a, b) => a - b);
const p95 = percentile(times, 95);
process.stdout.write(
  `${RUNS} photo searches over ${all.length} photos: p50 ${percentile(times, 50).toFixed(1)} ms, ` +
    `p95 ${p95.toFixed(1)} ms, max ${(times.at(-1) ?? 0).toFixed(1)} ms; ` +
    `own photo first ${firsts}/${RUNS}.\n`,
);
if (p95 >= BUDGET_MS) {
  process.stderr.write(`Over the ${BUDGET_MS} ms budget.\n`);
  process.exit(1);
}
