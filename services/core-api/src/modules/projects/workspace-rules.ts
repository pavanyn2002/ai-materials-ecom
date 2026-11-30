// Vendor-led workspaces' rules (docs/design/vendor-workspaces.md §1, §3; TV-02): the machine, who
// may join (W3), when a vendor may activate (W7), the link's token (W2) and the contact kept (W4).
// Pure: the clock's now and the hash key are arguments.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { normaliseContact, stateMachine, type ContactKind } from '@platform/kernel';
import type { ProjectStatus } from './rules';

export const WORKSPACE_STATUSES = ['invited', 'joined', 'active', 'withdrawn'] as const;
export type WorkspaceStatus = (typeof WORKSPACE_STATUSES)[number];

/** §3. A reissued link stays `invited`; a joined workspace is activated once. */
export const WORKSPACE = stateMachine<WorkspaceStatus>('workspace', {
  invited: ['joined', 'withdrawn'],
  joined: ['active'],
  active: [],
  withdrawn: [],
});

const DAY_MS = 86_400_000;

/** W2: 32 random bytes, base64url, answered once; only its SHA-256 is kept. */
export function newLinkToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: tokenHash(token) };
}

export const tokenHash = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex');

export const linkExpiry = (now: Date, days: number): Date =>
  new Date(now.getTime() + days * DAY_MS);

/** W2: a token works while the workspace is invited and before its expiry. */
export const linkLive = (
  w: { status: WorkspaceStatus; tokenExpiresAt: Date | null },
  now: Date,
): boolean => w.status === 'invited' && w.tokenExpiresAt !== null && w.tokenExpiresAt > now;

/** W4: the keyed hash of a normalised contact; null when the value is not one. */
export function contactHashOf(kind: ContactKind, value: string, key: string): string | null {
  const normalised = normaliseContact(kind, value);
  if (!normalised) return null;
  return createHmac('sha256', Buffer.from(key, 'base64'))
    .update(`workspace:${kind}:${normalised}`)
    .digest('hex');
}

/** W4: the hint shown to the vendor, the client and Ops: `+91•••••••210`, `ra•••@example.in`. */
export function contactHintOf(kind: ContactKind, value: string): string | null {
  const normalised = normaliseContact(kind, value);
  if (!normalised) return null;
  if (kind === 'phone') return `${normalised.slice(0, 3)}${'•'.repeat(7)}${normalised.slice(-3)}`;
  const [local = '', domain = ''] = normalised.split('@');
  return `${local.slice(0, 2)}•••@${domain}`;
}

/**
 * W3: the joining user holds the invited contact, verified (read from Identity, never stored).
 * Their phone and email are hashed the same way and compared to the kept hash.
 */
export function holdsContact(
  invite: { contactKind: ContactKind; contactHash: string },
  contacts: { phone: string | null; email: string | null },
  key: string,
): boolean {
  const value = invite.contactKind === 'phone' ? contacts.phone : contacts.email;
  if (!value) return false;
  return contactHashOf(invite.contactKind, value, key) === invite.contactHash;
}

/**
 * W7: a joined workspace whose client accepted a quote, on a project not cancelled. A toolkit
 * quote the client accepted counts (V6); otherwise the project is contracted (or completed).
 */
export function activationProblem(
  w: { status: WorkspaceStatus; toolkitQuoteId: string | null },
  project: { status: ProjectStatus } | null,
): string | null {
  if (w.status === 'active') return null;
  if (w.status !== 'joined' || !project) return 'NOT_JOINED';
  if (project.status === 'cancelled') return 'PROJECT_CLOSED';
  if (w.toolkitQuoteId) return null;
  return project.status === 'contracted' || project.status === 'completed'
    ? null
    : 'NOT_ACCEPTED_YET';
}
