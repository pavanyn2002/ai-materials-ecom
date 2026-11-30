// Notification preferences (communications.md §6, notification-preferences.md N1–N3, N5). Security
// messages cannot be switched off; transactional messages keep at least one channel; marketing is
// on only while Identity's consent is given. TC-05 (messaging-consent.md MC1–MC3): every opt-in and
// opt-out on SMS and WhatsApp is recorded as proof, and marketing goes on them only with one.
import { AppError, type Clock } from '@platform/kernel';
import type { KnownEvent } from '@platform/contracts';
import type { Db, Tx } from '@platform/outbox';
import { and, eq, lt, lte } from 'drizzle-orm';
import {
  consentSettings,
  CONSENT_CHANNELS,
  isConsentChannel,
  provenMarketing,
  recordConsent,
  type ConsentEntry,
} from './consent';
import { marketingConsents, preferences, type Category, type ChannelKind } from './db/schema';
import type { CommsSettings } from './settings';

export const CATEGORIES: Category[] = ['security', 'transactional', 'lifecycle', 'marketing'];
export const CHANNELS: ChannelKind[] = ['email', 'sms', 'whatsapp', 'push'];

const DEFAULT_ON: Record<Category, boolean> = {
  security: true,
  transactional: true,
  lifecycle: true,
  marketing: false,
};

export interface Preference {
  category: Category;
  channel: ChannelKind;
  enabled: boolean;
}

const same = (a: Preference, b: Omit<Preference, 'enabled'>) =>
  a.category === b.category && a.channel === b.channel;

/** Every category and channel, from the stored rows and the defaults for the rest. */
export function defaultMatrix(rows: Preference[] = []): Preference[] {
  return CATEGORIES.flatMap((category) =>
    CHANNELS.map((channel) => ({
      category,
      channel,
      enabled: rows.find((r) => same(r, { category, channel }))?.enabled ?? DEFAULT_ON[category],
    })),
  );
}

/** The matrix after `changes`, or the first invariant they break (N5: checked as a whole). */
export function applyChanges(
  matrix: Preference[],
  changes: Preference[],
  marketingConsent: boolean,
): Preference[] {
  for (const change of changes) {
    if (change.category === 'security' && !change.enabled) {
      throw new AppError('CATEGORY_LOCKED', 400, 'Security messages cannot be switched off.');
    }
    if (change.category === 'marketing' && change.enabled && !marketingConsent) {
      throw new AppError(
        'CONSENT_MISSING',
        409,
        'Agree to offers and news first; then choose their channels.',
      );
    }
  }
  const next = matrix.map((p) => changes.findLast((c) => same(c, p)) ?? p);
  if (!next.some((p) => p.category === 'transactional' && p.enabled)) {
    throw new AppError(
      'CHANNEL_REQUIRED',
      400,
      'Keep at least one channel for order and payment updates.',
    );
  }
  return next;
}

/** Whether Identity's marketing consent is given, from Comms' copy (N3). */
export async function hasMarketingConsent(db: Db | Tx, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ granted: marketingConsents.granted })
    .from(marketingConsents)
    .where(eq(marketingConsents.userId, userId));
  return row?.granted ?? false;
}

/**
 * Channels this user has switched off for the category; security cannot be switched off, and
 * marketing is off everywhere without Identity's consent (N3). Read when the notifier queues a
 * message and again by the dispatcher before a held one goes.
 */
export async function channelsOff(
  db: Db | Tx,
  userId: string,
  category: Category,
): Promise<Set<ChannelKind>> {
  if (category === 'security') return new Set();
  if (category === 'marketing' && !(await hasMarketingConsent(db, userId))) {
    return new Set(CHANNELS);
  }
  const rows = await db
    .select({ channel: preferences.channel })
    .from(preferences)
    .where(
      and(
        eq(preferences.userId, userId),
        eq(preferences.category, category),
        eq(preferences.enabled, false),
      ),
    );
  const off = new Set(rows.map((r) => r.channel));
  // MC3: marketing on a phone channel only with a stored opt-in on it (none before TC-05 had one).
  if (category === 'marketing') {
    const proven = await provenMarketing(db, userId);
    for (const channel of CONSENT_CHANNELS) if (!proven.has(channel)) off.add(channel);
  }
  return off;
}

/**
 * MC3: the matrix as it acts: marketing on a phone channel without a proven opt-in shows off, so
 * the person sees it is and switching it on records the opt-in it lacks.
 */
async function effectiveMatrix(db: Db | Tx, userId: string, rows: Preference[]) {
  const matrix = defaultMatrix(rows);
  const proven = await provenMarketing(db, userId);
  return matrix.map((p) =>
    p.category === 'marketing' && isConsentChannel(p.channel) && p.enabled && !proven.has(p.channel)
      ? { ...p, enabled: false }
      : p,
  );
}

/** What a preferences change records as its proof (MC2): ids only. */
export interface ChoiceProof {
  requestId?: string | undefined;
}

export function createPreferenceService({
  db,
  clock,
  settings,
}: {
  db: Db;
  clock: Clock;
  /** The consent notice's version (MC2); its shipped value without the register. */
  settings?: CommsSettings | undefined;
}) {
  const rowsOf = (tx: Db | Tx, userId: string) =>
    tx.select().from(preferences).where(eq(preferences.userId, userId));

  return {
    async list(userId: string) {
      const [rows, marketingConsent] = await Promise.all([
        rowsOf(db, userId),
        hasMarketingConsent(db, userId),
      ]);
      return { preferences: await effectiveMatrix(db, userId, rows), marketingConsent };
    },

    async set(userId: string, changes: Preference[], proof: ChoiceProof = {}) {
      const { noticeVersion } = await consentSettings(settings);
      // shortcut: two saves at once may each pass N2 alone; the notifier's fallback (§5) still
      // sends money messages, so no lock is taken.
      await db.transaction(async (tx) => {
        const matrix = await effectiveMatrix(tx, userId, await rowsOf(tx, userId));
        const next = applyChanges(matrix, changes, await hasMarketingConsent(tx, userId));
        // MC2: each phone channel's choice the save changes, with the words' version and request.
        const requestEvidence: Record<string, string> = proof.requestId
          ? { requestId: proof.requestId }
          : {};
        const changed: ConsentEntry[] = next.flatMap((p) => {
          const before = matrix.find((m) => same(m, p))!;
          if (!isConsentChannel(p.channel) || p.category === 'security') return [];
          if (before.enabled === p.enabled) return [];
          return [
            {
              userId,
              channel: p.channel,
              category: p.category,
              action: p.enabled ? ('opt_in' as const) : ('opt_out' as const),
              source: 'preferences' as const,
              noticeVersion,
              evidence: requestEvidence,
            },
          ];
        });
        await recordConsent(tx, clock, changed);
        for (const change of changes) {
          await tx
            .insert(preferences)
            .values({ userId, ...change, updatedAt: clock.now() })
            .onConflictDoUpdate({
              target: [preferences.userId, preferences.category, preferences.channel],
              set: { enabled: change.enabled, updatedAt: clock.now() },
            });
        }
      });
    },
  };
}

export type PreferenceService = ReturnType<typeof createPreferenceService>;

/**
 * Marketing follows Identity's consent record (identity.md §5, docs/design/compliance.md K5): given,
 * marketing is on for every channel; withdrawn, it is off for every channel at once. Comms keeps
 * the consent itself too (N3). Runs in the event consumer's transaction. Only the newest event
 * by `occurredAt` counts: a redelivery, or an older event arriving late, changes nothing.
 */
export async function followMarketingConsent(
  tx: Tx,
  event: KnownEvent,
  clock: Clock,
  settings?: CommsSettings,
) {
  if (event.type !== 'identity.consent.recorded.v1' || event.data.purpose !== 'marketing') return;
  const { userId, granted } = event.data;
  const { phoneOwnOptIn } = await consentSettings(settings);
  const consentAt = new Date(event.occurredAt);
  const [newest] = await tx
    .insert(marketingConsents)
    .values({ userId, granted, consentAt, updatedAt: clock.now() })
    .onConflictDoUpdate({
      target: marketingConsents.userId,
      set: { granted, consentAt, updatedAt: clock.now() },
      // At the same instant a withdrawal wins over a grant.
      setWhere: (granted ? lt : lte)(marketingConsents.consentAt, consentAt),
    })
    .returning({ userId: marketingConsents.userId });
  if (!newest) return;
  // MC3: with `comms.consent.phone_own_opt_in` on, a general consent turns on email and push only;
  // SMS and WhatsApp each wait for the person's own opt-in. A withdrawal turns every channel off.
  const channels =
    granted && phoneOwnOptIn ? CHANNELS.filter((c) => !isConsentChannel(c)) : CHANNELS;
  // MC2: Identity keeps the notice the person read; its event is the proof on each phone channel.
  await recordConsent(
    tx,
    clock,
    channels.filter(isConsentChannel).map((channel) => ({
      userId,
      channel,
      category: 'marketing' as const,
      action: granted ? ('opt_in' as const) : ('opt_out' as const),
      source: 'identity_consent' as const,
      evidence: { eventId: event.id },
    })),
  );
  for (const channel of channels) {
    await tx
      .insert(preferences)
      .values({ userId, category: 'marketing', channel, enabled: granted, updatedAt: clock.now() })
      .onConflictDoUpdate({
        target: [preferences.userId, preferences.category, preferences.channel],
        set: { enabled: granted, updatedAt: clock.now() },
      });
  }
}
