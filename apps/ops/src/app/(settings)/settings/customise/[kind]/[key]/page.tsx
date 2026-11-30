// One definition's revisions (adaptability.md §3, A1): newest first, each with what changed from the
// revision before it, who drafted and activated it, and the viewer's steps; a new revision starts
// from the body in force. In the admin's look (TF-UI-31): a record page, each revision a panel
// with its facts and steps, the new revision's editor under them.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  CODE,
  Disclosure,
  Facts,
  HINT,
  OpsHead,
  Page,
  Panel,
  ROW_LINK,
  SUB_TITLE,
  Surface,
} from '../../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../../components/flash';
import { EmptyState } from '../../../../../../components/kit';
import { APPROVAL_POLICY_KIND } from '../../../../../../lib/approval-policy';
import {
  bodyDiff,
  itemDecisionText,
  ITEM_KEY,
  KIND_NAME,
  mayDraft,
} from '../../../../../../lib/customise';
import { moment } from '../../../../../../lib/orders';
import { STAGE_TEMPLATE_KIND } from '../../../../../../lib/stage-template';
import { can, coreApi } from '../../../../../../lib/server';
import { PROVIDER_KIND } from '../../../../../../lib/config-console';
import { who } from '../../../../../../lib/settings';
import { attempt, requireCustomiseReader } from '../../../data';
import { Unavailable } from '../../../parts';
import { TestButton, TestOutcome } from '../../../providers/parts';
import { itemKinds } from '../../data';
import { ApprovalPolicyDraft } from '../../approval-policy/draft';
import { PolicyLines } from '../../approval-policy/lines';
import { PolicyReplay } from '../../approval-policy/replay';
import { DraftForm } from '../../draft-form';
import { JSON_BLOCK } from '../../editor';
import { StageLines } from '../../stage-template/lines';
import { StageTemplateDraft } from '../../stage-template/draft';
import { CustomFieldForm } from '../../field-form';
import { ItemActions, ItemStatusBadge } from '../../parts';

export const metadata: Metadata = { title: 'Definition history' };

/** Custom fields have a form of their own (R3-25). */
const CUSTOM_FIELD_KIND = 'custom_field';

const CHANGE_WORDS = { added: 'Added', removed: 'Removed', changed: 'Changed' } as const;

type Revision = {
  status: string;
  createdBy: string;
  createdAt: string;
  note?: string | null;
  activatedBy?: string | null;
  activatedAt?: string | null;
  validFrom?: string | null;
  citation?: string | null;
  disabledReason?: string | null;
};

/** A revision's facts: its state, who drafted and activated it, its citation. */
function revisionFacts(r: Revision, me: string) {
  return [
    {
      key: 'drafted',
      label: 'Drafted',
      value: (
        <>
          {who(r.createdBy, me)}, {moment(r.createdAt)}
          {r.note && <> · {r.note}</>}
        </>
      ),
    },
    ...(r.activatedBy && r.activatedAt
      ? [
          {
            key: 'activated',
            label: 'Activated',
            value: (
              <>
                {who(r.activatedBy, me)}, {moment(r.activatedAt)}
                {r.validFrom && <> · in force from {moment(r.validFrom)}</>}
              </>
            ),
          },
        ]
      : []),
    ...(r.citation ? [{ key: 'citation', label: 'Citation', value: r.citation }] : []),
  ];
}

export default async function ItemHistory({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string; key: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireCustomiseReader();
  const { kind: name, key: rawKey } = await params;
  const key = decodeURIComponent(rawKey);
  const query = await searchParams;
  if (!KIND_NAME.test(name) || !ITEM_KEY.test(key)) notFound();
  const { kinds, failed } = await itemKinds(staff.token);
  if (failed) return <Unavailable title="Definition history" />;
  // A kind the release lacks still shows its history (its items are disabled, A5).
  const kind = kinds.find((k) => k.kind === name);
  const history = await attempt(() =>
    coreApi(staff.token).GET('/admin/customise/history/{kind}/{key}', {
      params: { path: { kind: name, key } },
    }),
  );
  const revisions = history.data?.items ?? [];
  if (!history.error && revisions.length === 0) notFound();
  const inForce = revisions.find((r) => r.status === 'active');
  const page = `/settings/customise/${name}/${key}`;
  const now = new Date();
  // Approval policies (R3-27): a revision in words, and its 30-day replay when asked for.
  const policy = name === APPROVAL_POLICY_KIND;
  const replay = one(query.replay);

  return (
    <Page>
      <OpsHead
        back={
          kind
            ? { href: `/settings/customise/${name}`, label: kind.label }
            : { href: '/settings/customise', label: 'Customise' }
        }
        title={<span className="break-all">{key}</span>}
        lede={kind ? kind.help : `The kind "${name}" is not in this release.`}
        counts={[
          {
            key: 'revisions',
            value: revisions.length,
            label: revisions.length === 1 ? 'revision' : 'revisions',
          },
        ]}
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? history.error} />
      {revisions.length === 0 ? (
        <Surface>
          <EmptyState title="Not loaded" body="This did not load; the message above says why." />
        </Surface>
      ) : (
        revisions.map((r, i) => {
          const before = revisions[i + 1];
          const changes = before ? bodyDiff(before.body, r.body) : [];
          return (
            <Panel key={r.id} id={`revision-${r.revision}`} title={`Revision ${r.revision}`}>
              <div className="flex min-w-0 flex-col gap-5">
                <p className="flex flex-wrap items-center gap-2 text-sm text-ink">
                  <ItemStatusBadge item={r} /> {itemDecisionText(r)}
                  {r.disabledReason && <span className={HINT}>· {r.disabledReason}</span>}
                </p>
                <Facts items={revisionFacts(r, staff.userId)} />
                {before && (
                  <section className="flex min-w-0 flex-col gap-2">
                    <h3 className={SUB_TITLE}>Changed from revision {before.revision}</h3>
                    {changes.length === 0 ? (
                      <p className={HINT}>The same definition.</p>
                    ) : (
                      <ul className="flex list-disc flex-col gap-1 ps-5 text-sm break-words text-ink">
                        {changes.map((c) => (
                          <li key={c.path}>
                            {CHANGE_WORDS[c.change]} <code className={CODE}>{c.path}</code>
                            {c.before !== undefined && (
                              <>
                                : <del className="text-danger-fg">{c.before}</del>
                              </>
                            )}
                            {c.after !== undefined && (
                              <>
                                {c.before === undefined ? ': ' : ' → '}
                                <ins className="text-success-fg no-underline">{c.after}</ins>
                              </>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}
                {name === STAGE_TEMPLATE_KIND && <StageLines body={r.body} itemKey={key} />}
                {policy && <PolicyLines body={r.body} />}
                {policy &&
                  (r.status === 'draft' || r.status === 'active') &&
                  (replay === r.id ? (
                    <PolicyReplay token={staff.token} process={key} body={r.body} />
                  ) : (
                    <p className="text-sm">
                      <Link href={`${page}?replay=${r.id}#replay`} className={ROW_LINK}>
                        Replay revision {r.revision} over the last 30 days
                      </Link>
                    </p>
                  ))}
                <Disclosure summary="The whole definition">
                  <pre className={JSON_BLOCK}>{JSON.stringify(r.body, null, 2)}</pre>
                </Disclosure>
                {name === PROVIDER_KIND && (r.status === 'draft' || r.status === 'active') && (
                  <div className="flex flex-col items-start gap-2">
                    <TestOutcome
                      itemId={r.id}
                      tested={one(query.tested)}
                      result={one(query.result)}
                      label={`Revision ${r.revision}`}
                    />
                    {can(staff, 'providers:manage') && (
                      <TestButton itemId={r.id} label={`revision ${r.revision}`} returnTo={page} />
                    )}
                  </div>
                )}
                <ItemActions item={r} kind={kind} staff={staff} returnTo={page} now={now} />
              </div>
            </Panel>
          );
        })
      )}
      {kind && mayDraft(kind, staff.permissions) && (
        <Surface id="new-revision" className="scroll-mt-6">
          {kind.kind === STAGE_TEMPLATE_KIND ? (
            <StageTemplateDraft kind={kind} itemKey={key} body={inForce?.body} />
          ) : name === CUSTOM_FIELD_KIND ? (
            <div className="flex min-w-0 flex-col gap-5">
              <CustomFieldForm itemKey={key} body={inForce?.body ?? revisions[0]?.body} />
              <Disclosure summary="Write the revision as JSON instead (to delete the field, for one)">
                <DraftForm kind={kind} itemKey={key} body={inForce?.body} />
              </Disclosure>
            </div>
          ) : kind.kind === APPROVAL_POLICY_KIND ? (
            <ApprovalPolicyDraft kind={kind} staff={staff} itemKey={key} body={inForce?.body} />
          ) : (
            <DraftForm kind={kind} itemKey={key} body={inForce?.body} />
          )}
        </Surface>
      )}
    </Page>
  );
}
