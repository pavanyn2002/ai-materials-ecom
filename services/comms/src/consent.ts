// Consent on SMS and WhatsApp (docs/design/messaging-consent.md MC1–MC5; plan TC-05): the
// proof of each opt-in and opt-out per channel and category, written where the choice is made;
// marketing on a phone channel goes only with a stored opt-in; and a STOP from a number reaches
// every channel to it. The words and the notice's version are settings the lawyer confirms.
import { newId, type Clock } from '@platform/kernel';
import type { Db, Tx } from '@platform/outbox';
import { and, asc, desc, eq } from 'drizzle-orm';
import {
  consentRecords,
  type Category,
  type ChannelKind,
  type ConsentAction,
  type ConsentChannel,
  type ConsentSource,
} from './db/schema';
import { COMMS_SETTING_DEFAULTS, type CommsSettings } from './settings';

export const CONSENT_CHANNELS: readonly ConsentChannel[] = ['sms', 'whatsapp'];

export const isConsentChannel = (channel: ChannelKind): channel is ConsentChannel =>
  channel === 'sms' || channel === 'whatsapp';

export interface ConsentEntry {
  userId?: string | undefined;
  phoneHash?: string | undefined;
  channel: ConsentChannel;
  category: Category;
  action: ConsentAction;
  source: ConsentSource;
  noticeVersion?: string | undefined;
  evidence: Record<string, string>;
  /** When it was said: a keyword's message time; the recording time otherwise. */
  at?: Date | undefined;
}

/** MC1: one proof row, in the caller's transaction. */
export async function recordConsent(tx: Db | Tx, clock: Clock, entries: readonly ConsentEntry[]) {
  if (entries.length === 0) return;
  const now = clock.now();
  await tx.insert(consentRecords).values(
    entries.map((e) => ({
      id: newId('ccr'),
      userId: e.userId ?? null,
      phoneHash: e.phoneHash ?? null,
      channel: e.channel,
      category: e.category,
      action: e.action,
      source: e.source,
      noticeVersion: e.noticeVersion ?? null,
      evidence: e.evidence,
      occurredAt: e.at ?? now,
    })),
  );
}

/** The person's latest choice on each phone channel for a category, in one read. */
export async function latestChoices(
  db: Db | Tx,
  userId: string,
  category: Category,
): Promise<Map<ConsentChannel, ConsentAction>> {
  const rows = await db
    .selectDistinctOn([consentRecords.channel], {
      channel: consentRecords.channel,
      action: consentRecords.action,
    })
    .from(consentRecords)
    .where(and(eq(consentRecords.userId, userId), eq(consentRecords.category, category)))
    .orderBy(asc(consentRecords.channel), desc(consentRecords.occurredAt), desc(consentRecords.id));
  return new Map(rows.map((r) => [r.channel, r.action]));
}

/** MC3: the phone channels the person's marketing opt-in is proven on. */
export async function provenMarketing(db: Db | Tx, userId: string): Promise<Set<ConsentChannel>> {
  const latest = await latestChoices(db, userId, 'marketing');
  return new Set(CONSENT_CHANNELS.filter((channel) => latest.get(channel) === 'opt_in'));
}

/** MC4: whether the number's latest keyword on this channel stopped marketing to it. */
export async function numberStopped(
  db: Db | Tx,
  phoneHash: string,
  channel: ConsentChannel,
): Promise<boolean> {
  const [row] = await db
    .select({ action: consentRecords.action })
    .from(consentRecords)
    .where(
      and(
        eq(consentRecords.phoneHash, phoneHash),
        eq(consentRecords.channel, channel),
        eq(consentRecords.category, 'marketing'),
      ),
    )
    .orderBy(desc(consentRecords.occurredAt), desc(consentRecords.id))
    .limit(1);
  return row?.action === 'opt_out';
}

/** The words a number sends to stop or start marketing (`comms.consent.*_words`). */
export interface ConsentWords {
  stop: readonly string[];
  start: readonly string[];
}

const normal = (text: string) =>
  text
    .normalize('NFKC')
    .trim()
    .replace(/[.!]+$/, '')
    .replace(/\s+/g, ' ')
    .toUpperCase();

/** MC4: the keyword a whole message is, or null; anything else said is not a keyword. */
export function keywordOf(text: string, words: ConsentWords): 'stop' | 'start' | null {
  const said = normal(text);
  if (said.length === 0 || said.length > 40) return null;
  if (words.stop.some((w) => normal(w) === said)) return 'stop';
  if (words.start.some((w) => normal(w) === said)) return 'start';
  return null;
}

/** The consent settings in force, each its shipped value where the register cannot say. */
export async function consentSettings(settings: CommsSettings | undefined) {
  const d = COMMS_SETTING_DEFAULTS;
  const [noticeVersion, phoneOwnOptIn, stop, start] = await Promise.all([
    settings?.text
      ? settings.text('comms.consent.notice_version')
      : d['comms.consent.notice_version'],
    settings?.boolean
      ? settings.boolean('comms.consent.phone_own_opt_in')
      : d['comms.consent.phone_own_opt_in'],
    settings ? settings.list<string>('comms.consent.stop_words') : d['comms.consent.stop_words'],
    settings ? settings.list<string>('comms.consent.start_words') : d['comms.consent.start_words'],
  ]);
  return { noticeVersion, phoneOwnOptIn, words: { stop, start } };
}
