'use client';
// A PDF chosen on the BOQ upload page (docs/design/boq.md B9; TD-02 item 5): the browser cannot
// read its rows, so the buyer may have the AI read them. The page says plainly that the rows come
// back as drafts (each with its page and how sure the AI is, matched to nothing and out of the cart
// until accepted, corrected or left out) and that the PDF is kept with the BOQ; "Read the PDF"
// uploads it and opens the new BOQ's review. When the AI makes no BOQ (switched off, its day's reads used,
// failed), the reason is said with the way to type or paste the rows instead, which stays open.
import { Alert, cn } from '@brand/site-ui';
import { useState } from 'react';
import { readBoqPdf } from '../../app/account/(signed-in)/boqs/actions';
import type { BoqOwnerChoice } from '../../lib/account/boq-owners';
import { PDF_TYPE, pdfReasonText, type PdfReadAnswer } from '../../lib/account/boq-pdf';
import { uploadBoqFile } from '../../lib/account/boq-upload';
import { boqErrorText } from '../../lib/account/boqs';
import type { Locale } from '../../i18n/catalogue';
import { useLocale, useT } from '../../i18n/client';
import { tradeBoqs } from '../../i18n/messages/trade-boqs';
import { cta, HINT } from '../ds/styles';

type Reading = { state: 'idle' } | { state: 'reading' } | { state: 'failed'; problem: string };

/** What the uploader is told when the AI made no BOQ, in words. */
function problemOf(answer: Exclude<PdfReadAnswer, { ok: true }>, locale: Locale, maxRows: number) {
  if ('reason' in answer) return pdfReasonText(answer.reason, locale);
  return boqErrorText(answer.error, locale, maxRows) ?? pdfReasonText('failed', locale);
}

export function BoqPdfReader({
  file,
  name,
  owner = null,
  sourceDays,
  maxRows,
}: {
  file: File;
  /** The BOQ's name as typed in the uploader. */
  name: string;
  /** B11: the business (and site) it is made for; none for the customer's own. */
  owner?: BoqOwnerChoice | null;
  sourceDays: number;
  maxRows: number;
}) {
  const t = useT(tradeBoqs);
  const locale = useLocale();
  const [reading, setReading] = useState<Reading>({ state: 'idle' });

  async function read() {
    const fail = (problem: string) => setReading({ state: 'failed', problem });
    if (!name.trim()) return fail(boqErrorText('boq_name', locale, maxRows) ?? '');
    setReading({ state: 'reading' });
    const sourceMediaId = await uploadBoqFile(file, PDF_TYPE);
    if (!sourceMediaId) return fail(pdfReasonText('upload', locale));
    const owned = owner
      ? { orgId: owner.orgId, ...(owner.contextId ? { contextId: owner.contextId } : {}) }
      : {};
    const answer = await readBoqPdf({ name, sourceMediaId, ...owned }).catch((): PdfReadAnswer => ({
      ok: false,
      reason: 'failed',
    }));
    if (!answer.ok) return fail(problemOf(answer, locale, maxRows));
    window.location.assign(`/account/boqs/${answer.id}?notice=boq_pdf_read`);
  }

  return (
    <section
      aria-label={t('pdfTitle')}
      className="flex min-w-0 flex-col gap-3 rounded-container border border-info-border bg-info-bg p-4 text-sm text-info-fg"
    >
      <p className="font-medium">{t('pdfTitle')}</p>
      <p>{t('pdfIntro')}</p>
      <p>{t('pdfKept', { days: sourceDays })}</p>
      {reading.state === 'reading' ? (
        <p role="status" className={HINT}>
          {t('pdfReading')}
        </p>
      ) : null}
      {reading.state === 'failed' ? <Alert tone="warning">{reading.problem}</Alert> : null}
      <button
        type="button"
        className={cn(cta('signal', 'md'), 'self-start')}
        disabled={reading.state === 'reading'}
        onClick={() => void read()}
      >
        {t('pdfRead')}
      </button>
    </section>
  );
}
