// Projects' parts of the shared scripts where the product has no projects (docs/design/editions.md
// §7, §8): a Materials tree reads these through `./index.ts`. The scripts call them only when the
// edition has Projects, which a Materials tree's services refuse, so each one says so and stops.
// The same names as `./projects.ts`.
import type { LoadPart } from '../load-kit';

const off = (what: string) => new Error(`${what}: Projects is not part of this product`);

export async function smokeQuickJobs(_s: object): Promise<void> {
  throw off('the quick jobs smoke');
}

export async function smokeSecondCity(_s: object, _c: object): Promise<void> {
  throw off("the second city's smoke");
}

export async function workLoad(_ctx: object): Promise<LoadPart> {
  throw off("the site work's load fixtures");
}
