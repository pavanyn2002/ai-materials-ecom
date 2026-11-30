// A warranty as Ops open and void it (warranties.md W5; ops-projects-catalogue.md, FS-05): its
// link, whether it may still be voided, its source's page in Ops, and the void form's reason.
// core-api checks again. Pure: unit-tested.
export const WARRANTY_ID = /^wty_[0-9A-HJKMNP-TV-Z]{26}$/;
export const warrantyHref = (id: string) => `/aftersales/warranties/${id}`;

/** W5: only a warranty not already void is voided (an expired one too, to record why). */
export const mayVoid = (w: { status: 'active' | 'expired' | 'void' }) => w.status !== 'void';

/** Where the warranty came from, when Ops has a page for it. */
export function sourceHref(
  kind: 'order_line' | 'project' | 'quick_job',
  id: string,
): string | null {
  if (kind === 'project') return `/projects/${id}`;
  if (kind === 'quick_job') return `/queues/quick-jobs/${id}`;
  return /^mto_/.test(id) ? `/marketplace/orders/${id}` : null;
}

/** The void's reason: 3 to 500 characters. */
export function readVoid(form: {
  get(name: string): unknown;
}): { ok: true; body: { reason: string } } | { ok: false; error: string } {
  const reason = String(form.get('reason') ?? '').trim();
  return reason.length >= 3 && reason.length <= 500
    ? { ok: true, body: { reason } }
    : { ok: false, error: 'warranty_reason' };
}
