'use client';
// A site's keeping form and its drafts (docs/design/site-inventory.md S5 to S9; TD-26): a keeper
// records an issue, a use, an unused return, waste or a count. Each is drafted on this device first
// with its own key and kept there (local storage, per member and business) until core-api takes
// it, so a lost connection or a closed tab loses nothing and a draft sent twice is recorded once.
// Drafts not yet taken are listed as not synced, sent again on "Send now", on opening the page and
// when the connection returns; one core-api refused shows why, to discard. In the site's look.
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { sendStockDraft } from '../../app/account/(signed-in)/purchases/stock/actions';
import { useT } from '../../i18n/client';
import { hasKey } from '../../i18n/catalogue';
import { tradeSiteStock } from '../../i18n/messages/trade-site-stock';
import { moment } from '../../lib/account/format';
import {
  afterSending,
  draftsKey,
  KEEP_KINDS,
  MAX_CREW,
  MAX_NOTE,
  parseKeep,
  readDrafts,
  retryable,
  unsent,
  WASTE_REASONS,
  withDraft,
  type DraftAnswer,
  type KeepKind,
  type StockDraft,
} from '../../lib/account/site-stock';
import { CONTROL, cta, FIELD, HINT } from '../ds/styles';
import { FIELD_ROW, FORM, Muted, Notice, StatusBadge } from './ds';

export interface KeeperLine {
  id: string;
  name: string;
  lot: string;
  available: number;
}
export interface KeeperIssue {
  id: string;
  balanceId: string;
  crew: string;
  outstanding: number;
}

function load(storageKey: string): StockDraft[] {
  try {
    return readDrafts(window.localStorage.getItem(storageKey));
  } catch {
    return [];
  }
}
function store(storageKey: string, drafts: readonly StockDraft[]) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(drafts));
  } catch {
    // Storage full or blocked: the draft lives as long as the page does.
  }
}

export function SiteStockKeeper({
  orgId,
  contextId,
  userId,
  lines,
  issues,
  mayCount,
}: {
  orgId: string;
  contextId: string;
  userId: string;
  lines: readonly KeeperLine[];
  issues: readonly KeeperIssue[];
  /** Counts are the business's correctors' (S7). */
  mayCount: boolean;
}) {
  const t = useT(tradeSiteStock);
  const router = useRouter();
  const storageKey = draftsKey(userId, orgId);
  const [drafts, setDrafts] = useState<StockDraft[]>([]);
  const [kind, setKind] = useState<KeepKind>('issue');
  const [lineId, setLineId] = useState(lines[0]?.id ?? '');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ tone: 'success' | 'warning' | 'danger'; text: string } | null>(
    null,
  );
  const errorWords = useCallback(
    (code: string) => {
      const key = `error.${code}`;
      return hasKey(tradeSiteStock, key) ? t(key as never) : t('error.form');
    },
    [t],
  );

  /** Sends one draft and keeps what core-api did not take. */
  const send = useCallback(
    async (draft: StockDraft): Promise<DraftAnswer> => {
      let answer: DraftAnswer;
      try {
        answer = await sendStockDraft(draft);
      } catch {
        answer = { ok: false, offline: true };
      }
      const next = afterSending(load(storageKey), draft.key, answer);
      store(storageKey, next);
      setDrafts(next);
      return answer;
    },
    [storageKey],
  );

  /** Every unsent draft of this site, oldest first, until one cannot reach core-api. */
  const flush = useCallback(async () => {
    let took = false;
    for (const draft of unsent(load(storageKey), contextId)) {
      const answer = await send(draft);
      // Unreachable or busy (review 3): stop, and send the rest later.
      if (!answer.ok && ('offline' in answer || retryable(answer.error))) break;
      took ||= answer.ok;
    }
    if (took) router.refresh();
  }, [contextId, router, send, storageKey]);

  useEffect(() => {
    setDrafts(load(storageKey));
    void flush();
    const online = () => void flush();
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [flush, storageKey]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const parsed = parseKeep(new FormData(form), new Date());
    if (!parsed.ok) return setSaid({ tone: 'danger', text: errorWords(parsed.error) });
    const draft: StockDraft = {
      key: crypto.randomUUID(),
      orgId,
      contextId,
      body: parsed.value,
      at: new Date().toISOString(),
      refused: null,
    };
    // Kept on the device before anything is sent (S9).
    const kept = withDraft(load(storageKey), draft);
    store(storageKey, kept);
    setDrafts(kept);
    setBusy(true);
    const answer = await send(draft);
    setBusy(false);
    if (answer.ok) {
      form.reset();
      setSaid({ tone: 'success', text: t('synced') });
      router.refresh();
    } else if ('offline' in answer || retryable(answer.error)) {
      setSaid({ tone: 'warning', text: t('offline') });
    } else {
      setSaid({ tone: 'danger', text: errorWords(answer.error) });
    }
  }

  function discard(key: string) {
    const next = load(storageKey).filter((d) => d.key !== key);
    store(storageKey, next);
    setDrafts(next);
  }

  const here = drafts.filter((d) => d.contextId === contextId);
  const chosen = lines.find((l) => l.id === lineId);
  const kinds = KEEP_KINDS.filter((k) => k !== 'count' || mayCount);
  const settles = kind === 'consumption' || kind === 'crew_return' || kind === 'waste';
  return (
    <div className="flex min-w-0 flex-col gap-5">
      {said ? <Notice tone={said.tone}>{said.text}</Notice> : null}
      <form onSubmit={(e) => void submit(e)} className={FORM}>
        <div className={FIELD_ROW}>
          <label className={FIELD}>
            <span>{t('kindLabel')}</span>
            <select
              className={CONTROL}
              name="kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as KeepKind)}
            >
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {t(`kind.${k}`)}
                </option>
              ))}
            </select>
          </label>
          <label className={FIELD}>
            <span>{t('lineLabel')}</span>
            <select
              className={CONTROL}
              name="balanceId"
              value={lineId}
              onChange={(e) => setLineId(e.target.value)}
              required
            >
              {lines.map((l) => (
                <option key={l.id} value={l.id}>
                  {t('sendQuantity', {
                    name: l.lot ? `${l.name} · ${t('lot', { lot: l.lot })}` : l.name,
                    available: l.available,
                  })}
                </option>
              ))}
            </select>
          </label>
        </div>
        {kind === 'count' ? (
          <label className={FIELD}>
            <span>{t('countedLabel')}</span>
            <input className={CONTROL} name="counted" inputMode="numeric" required />
            {/* Review 2: the count is of the store as this page showed it. */}
            <input type="hidden" name="expected" value={chosen?.available ?? ''} />
          </label>
        ) : (
          <label className={FIELD}>
            <span>{t('quantityLabel')}</span>
            <input className={CONTROL} name="quantity" inputMode="numeric" required />
          </label>
        )}
        {kind === 'issue' ? (
          <div className={FIELD_ROW}>
            <label className={FIELD}>
              <span>{t('crewLabel')}</span>
              <input className={CONTROL} name="crew" maxLength={MAX_CREW} required />
            </label>
            <label className={FIELD}>
              <span>{t('workPackageLabel')}</span>
              <input className={CONTROL} name="workPackage" maxLength={MAX_CREW} />
            </label>
          </div>
        ) : null}
        {settles ? (
          <label className={FIELD}>
            <span>{t('issueLabel')}</span>
            <select className={CONTROL} name="issueId" required={kind === 'crew_return'}>
              {kind === 'crew_return' ? null : <option value="">{t('fromStore')}</option>}
              {issues
                .filter((i) => i.balanceId === lineId)
                .map((i) => (
                  <option key={i.id} value={i.id}>
                    {`${i.crew} · ${i.outstanding}`}
                  </option>
                ))}
            </select>
          </label>
        ) : null}
        {kind === 'waste' ? (
          <label className={FIELD}>
            <span>{t('reasonLabel')}</span>
            <select className={CONTROL} name="reason" required>
              {WASTE_REASONS.map((r) => (
                <option key={r} value={r}>
                  {t(`reason.${r}`)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className={FIELD}>
          <span>{t('noteLabel')}</span>
          <textarea
            className={CONTROL}
            name="note"
            rows={2}
            maxLength={MAX_NOTE}
            required={kind === 'count'}
          />
        </label>
        <p className={HINT}>{t('noteHint')}</p>
        <button type="submit" disabled={busy} className={`${cta('signal', 'md')} self-start`}>
          {busy ? t('sending') : t('record')}
        </button>
      </form>
      {here.length > 0 ? (
        <section aria-label={t('draftsTitle')} className="flex min-w-0 flex-col gap-3">
          <h3 className="font-heading text-base font-semibold text-ink">{t('draftsTitle')}</h3>
          <Muted>{t('draftsLede')}</Muted>
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {here.map((d) => (
              <li
                key={d.key}
                className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3"
              >
                <span className="min-w-0 text-sm break-words text-ink">
                  {t('draftLine', {
                    kind: t(`kind.${d.body.kind}`),
                    quantity: d.body.quantity ?? d.body.counted ?? 0,
                    when: moment(d.at),
                  })}
                  {d.refused ? (
                    <span className="block text-danger">
                      {t('draftRefused', { reason: errorWords(d.refused) })}
                    </span>
                  ) : null}
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  {d.refused ? null : <StatusBadge label={t('draftsTitle')} tone="waiting" />}
                  {d.refused ? null : (
                    <button
                      type="button"
                      className={cta('outline', 'sm')}
                      onClick={() => void flush()}
                    >
                      {t('sendNow')}
                    </button>
                  )}
                  <button
                    type="button"
                    className={cta('outline', 'sm')}
                    onClick={() => discard(d.key)}
                  >
                    {t('discard')}
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
