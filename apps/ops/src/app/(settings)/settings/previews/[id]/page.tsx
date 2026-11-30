// A preview (adaptability.md §10.2, A6; R3-37): the drafts it names, until when it lets them be
// activated, and each effect core-api worked out: its counts, what it cannot tell, and samples
// (the viewer's cities' records only, cities.md C7). A proposed commission or platform-fee rule is
// added from here, as it was previewed; a setting's or definition's draft is activated where it
// waits (Approvals, or its own page), within the preview's 24 hours.
// In the admin's look (TF-UI-40): the drafts and each effect in a card, its counts first.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Alert, CODE, HINT, OpsHead, Page, TEXT_LINK } from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card } from '../../../../../components/kit';
import { moment } from '../../../../../lib/orders';
import {
  countsText,
  PREVIEW_ID,
  previewReturn,
  ruleText,
  sampleText,
  type PreviewDraft,
  type PreviewEffect,
} from '../../../../../lib/previews';
import { can, coreApi, requireStaff, type Staff } from '../../../../../lib/server';
import { errorText } from '../../../../../lib/messages';
import { attempt } from '../../data';
import { PendingButton } from '../../pending-button';
import { Unavailable } from '../../parts';
import { addPreviewedRule } from '../actions';

export const metadata: Metadata = { title: 'Preview' };

/** A list of short lines, one under the other. */
// i18n-ignore: class names
const LINES = 'flex flex-col gap-2 text-sm leading-relaxed text-ink';

/** The way back, drawn as OpsHead's. */
// i18n-ignore: class names
const BACK_LINK =
  'text-brand-ink focus-visible:ring-focus-ring w-fit rounded-sm text-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3';

interface PreviewOut {
  id: string;
  drafts: PreviewDraft[];
  effects: PreviewEffect[];
  requestedBy: string;
  requestedAt: string;
  freshUntil: string;
  fresh: boolean;
}

export default async function PreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  const { id } = await params;
  const query = await searchParams;
  if (!PREVIEW_ID.test(id)) notFound();
  const back = previewReturn(one(query.returnTo));
  const found = await attempt(() =>
    coreApi(staff.token).GET('/admin/customise/previews/{id}', { params: { path: { id } } }),
  );
  if (found.error === 'NOT_FOUND') notFound();
  const preview = found.data as PreviewOut | undefined;
  if (!preview) {
    return found.error === 'FORBIDDEN' ? (
      <Page>
        <PreviewHead back={back} />
        <Flash error="preview_forbidden" />
      </Page>
    ) : (
      <Unavailable title="Preview" />
    );
  }
  return (
    <Page>
      <PreviewHead
        back={back}
        state={
          preview.fresh ? (
            <Badge tone="success">Lets them be activated until {moment(preview.freshUntil)}</Badge>
          ) : (
            <Badge tone="warning">More than 24 hours old: preview again before activating</Badge>
          )
        }
        made={`Made ${moment(preview.requestedAt)}`}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <Drafts preview={preview} staff={staff} />
      {preview.effects.length === 0 ? (
        <Card title="What it changes">
          <p className={HINT}>Nothing these drafts change has an effect a preview can show.</p>
        </Card>
      ) : (
        preview.effects.map((effect, i) => (
          <EffectCard key={`${effect.effect}-${i}`} effect={effect} />
        ))
      )}
    </Page>
  );
}

/**
 * The page's head under its way back: drawn as OpsHead's own way back, but named "Back" alone
 * (the e2e suite follows it by that name), so the arrow is hidden from screen readers.
 */
function PreviewHead({ back, state, made }: { back: string; state?: ReactNode; made?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Link href={back} className={BACK_LINK}>
        <span aria-hidden="true">← </span>Back
      </Link>
      <OpsHead title="Preview" eyebrow={state} meta={made} />
    </div>
  );
}

/** What the preview names; a rule may be added from here, as it was previewed. */
function Drafts({ preview, staff }: { preview: PreviewOut; staff: Staff }) {
  const adds = preview.fresh && can(staff, 'pricing:manage');
  return (
    <Card title="The drafts it names">
      <ul className={LINES}>
        {preview.drafts.map((d) => (
          <li key={d.type === 'pricing_rule' ? `${d.kind}-${d.scope}` : d.id}>
            {d.type === 'setting' && (
              <>
                Setting <code className={CODE}>{d.key}</code>
                {d.scope !== 'default' && <span className={HINT}> ({d.scope})</span>}
                {d.validFrom ? `, from ${moment(d.validFrom)}` : ', when activated'}
              </>
            )}
            {d.type === 'item' && (
              <>
                {d.kind}{' '}
                <Link href={`/settings/customise/${d.kind}/${d.key}`} className={TEXT_LINK}>
                  {d.key}
                </Link>{' '}
                <span className={HINT}>revision {d.revision}</span>
              </>
            )}
            {d.type === 'pricing_rule' && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span>
                  {ruleText(d)},{' '}
                  {d.effectiveFrom ? `from ${moment(d.effectiveFrom)}` : 'from when it is added'}
                </span>
                {adds && <AddRule draft={d} previewId={preview.id} />}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function AddRule({
  draft,
  previewId,
}: {
  draft: Extract<PreviewDraft, { type: 'pricing_rule' }>;
  previewId: string;
}) {
  return (
    <form action={addPreviewedRule}>
      <input type="hidden" name="previewId" value={previewId} />
      <input type="hidden" name="kind" value={draft.kind} />
      <input type="hidden" name="scope" value={draft.scope} />
      <input type="hidden" name="rateBps" value={draft.rateBps ?? ''} />
      <input type="hidden" name="amountPaise" value={draft.amountPaise ?? ''} />
      <input type="hidden" name="effectiveFrom" value={draft.effectiveFrom ?? ''} />
      <PendingButton size="sm" variant="primary">
        Add this rule<span className="sr-only"> {ruleText(draft)}</span>
      </PendingButton>
    </form>
  );
}

function EffectCard({ effect }: { effect: PreviewEffect }) {
  return (
    <Card title={effect.label}>
      {effect.failed ? (
        <Alert tone="warning" role="alert">
          This could not be worked out ({errorText(effect.failed) ?? effect.failed}); the rest of
          the preview stands.
        </Alert>
      ) : (
        <p className="text-sm text-ink">
          <strong className="text-base font-semibold">{countsText(effect.counts)}</strong>
          {effect.truncated && <span className={HINT}> (more than were looked at)</span>}
        </p>
      )}
      {effect.notes.map((note) => (
        <p key={note} className={HINT}>
          {note}
        </p>
      ))}
      {effect.samples.length > 0 && (
        <ul className={`${LINES} border-l-2 border-border pl-3`}>
          {effect.samples.map((s, i) => (
            <li key={i}>{sampleText(effect.effect, s)}</li>
          ))}
        </ul>
      )}
      {effect.placed && effect.samples.length === 0 && !effect.failed && (
        <p className={HINT}>No example to show in your cities.</p>
      )}
    </Card>
  );
}
