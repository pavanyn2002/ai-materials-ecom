// Handles the CMS's revalidation call (docs/design/content.md C4); the route passes in Next's
// revalidateTag, so this is tested without a running Next.js.
import { RevalidateRequest } from '@platform/contracts/content';
import { timingSafeEqual } from 'node:crypto';

/** Constant-time comparison, so the secret cannot be guessed byte by byte from timings. */
export function secretMatches(given: string | null, expected: string): boolean {
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function handleRevalidate(
  request: Request,
  secret: string,
  revalidate: (tag: string) => void,
): Promise<Response> {
  if (!secretMatches(request.headers.get('x-revalidate-secret'), secret)) {
    return Response.json({ error: { code: 'FORBIDDEN' } }, { status: 403 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const parsed = RevalidateRequest.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: { code: 'VALIDATION_FAILED' } }, { status: 400 });
  }
  for (const tag of parsed.data.tags) revalidate(tag);
  return Response.json({ revalidated: parsed.data.tags });
}
