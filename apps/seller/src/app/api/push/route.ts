// Web push for this device (docs/design/pwa.md §4): the VAPID key the page subscribes with, and
// registering or forgetting this browser in Comms as the signed-in person, for Seller Hub. The
// session cookie is httpOnly and the CSP keeps the page on Seller Hub's origin, so the page asks
// here. Writes come from Seller Hub's own pages only (S7) and only the parsed fields reach Comms.
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { crossSiteRefusal } from '../../../lib/same-origin';
import { comms, sessionToken } from '../../../lib/session';

const NO_STORE = { 'cache-control': 'no-store' };
const Endpoint = z.url().max(2048).startsWith('https://');
/** The browser's keys: 65 and 16 bytes, base64url (Comms checks the P-256 point too). */
const Keys = z.object({
  p256dh: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
  auth: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
});
const Register = z.object({
  endpoint: Endpoint,
  keys: Keys,
  label: z
    .string()
    .trim()
    .max(60)
    .regex(/^[\p{L}\p{N} .,()'/+-]+$/u)
    .optional(),
});
const Remove = z.object({ endpoint: Endpoint });

const answer = (body: unknown, status: number) =>
  NextResponse.json(body, { status, headers: NO_STORE });

/** Comms' error code, or `failed`. */
const codeOf = (error: unknown) =>
  (error as { error?: { code?: string } } | undefined)?.error?.code ?? 'failed';

export async function GET() {
  const { data, response } = await comms().GET('/v1/push/public-key');
  return data ? answer(data, 200) : answer({ error: 'PUSH_OFF' }, response.status);
}

type Write<T> = { ok: true; token: string; body: T } | { ok: false; refused: NextResponse };

/** The signed-in person's token and the parsed body, or the answer to send instead. */
async function writeOf<T>(request: Request, schema: z.ZodType<T>): Promise<Write<T>> {
  const refused = crossSiteRefusal(request);
  if (refused) return { ok: false, refused };
  const token = await sessionToken();
  if (!token) return { ok: false, refused: answer({ error: 'UNAUTHENTICATED' }, 401) };
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return { ok: false, refused: answer({ error: 'form' }, 422) };
  return { ok: true, token, body: parsed.data };
}

export async function POST(request: Request) {
  const write = await writeOf(request, Register);
  if (!write.ok) return write.refused;
  const { data, error, response } = await comms(write.token).POST('/v1/me/push-subscriptions', {
    body: { ...write.body, app: 'seller' },
  });
  return data ? answer(data, 201) : answer({ error: codeOf(error) }, response.status);
}

export async function DELETE(request: Request) {
  const write = await writeOf(request, Remove);
  if (!write.ok) return write.refused;
  const { error, response } = await comms(write.token).DELETE('/v1/me/push-subscriptions', {
    body: write.body,
  });
  if (response.status === 204) return new NextResponse(null, { status: 204, headers: NO_STORE });
  return answer({ error: codeOf(error) }, response.status);
}
