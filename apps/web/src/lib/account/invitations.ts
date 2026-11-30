// Invitations to a business the customer was asked to join (pro-team.md §4, R2-30): the site
// lists those of households and trade buyers, as Pro and Seller Hub list their own kinds. Pure:
// unit-tested.
import type { IdentityPaths } from '@platform/contracts/clients/identity';

export type Invitation =
  IdentityPaths['/v1/me/invitations']['get']['responses'][200]['content']['application/json']['invitations'][number];

/** The organisation kinds a person joins through this site. */
const SITE_KINDS: ReadonlySet<Invitation['orgKind']> = new Set(['household', 'trade_buyer']);

/** The invitations this site can act on, the soonest to lapse first. */
export const siteInvitations = (invitations: readonly Invitation[]): Invitation[] =>
  invitations
    .filter((i) => SITE_KINDS.has(i.orgKind))
    .sort((a, b) => a.expiresAt.localeCompare(b.expiresAt));

export const MEMBERSHIP_ID = /^mem_[0-9A-HJKMNP-TV-Z]{26}$/;

/** The pages that list invitations, and so the only ones an answer returns to. */
const PAGES = ['/account/projects', '/account/trade'] as const;
export type InvitationPage = (typeof PAGES)[number];
export const invitationPage = (value: unknown): InvitationPage =>
  PAGES.find((page) => page === value) ?? PAGES[0];

/**
 * The code an answer's failure shows: an invitation Identity no longer finds was withdrawn by the
 * business, answered elsewhere or let lapse, which a bare NOT_FOUND would not say.
 */
export const invitationError = (code: string): string =>
  code === 'NOT_FOUND' ? 'INVITATION_GONE' : code;

/** The page an answer returns to, with its notice or its error code. */
export const invitationBack = (
  page: InvitationPage,
  outcome: { notice: 'invitation_accepted' | 'invitation_declined' } | { error: string },
): string =>
  'notice' in outcome ? `${page}?notice=${outcome.notice}` : `${page}?error=${outcome.error}`;
