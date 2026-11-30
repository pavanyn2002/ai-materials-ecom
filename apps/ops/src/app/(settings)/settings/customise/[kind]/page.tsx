// One kind's definitions (adaptability.md §3): each key's revision in force and the drafts waiting,
// with the viewer's steps, and the generic draft form for a new key when the viewer may draft. In
// The admin's list-and-modal look (TF-UI-31): the
// definitions in a list card, the kind's "New …" in the head. A kind written as JSON opens its
// short form in a dialog the URL names (`?dialog=new`); a kind with an editor of its own (stage
// templates, custom fields, approval policies) keeps its long form on the page, under the list,
// and the head's "New …" leads to it.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  Disclosure,
  HINT,
  ListCard,
  OpsHead,
  Page,
  ROW_LINK,
  Surface,
  opsCta,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { EmptyState, TableScroll } from '../../../../../components/kit';
import { DialogLink, RouteDialog } from '../../../../../components/route-dialog';
import { APPROVAL_POLICY_KIND } from '../../../../../lib/approval-policy';
import { itemDecisionText, KIND_NAME, mayDraft, type ItemKind } from '../../../../../lib/customise';
import { dialogHref, openDialog } from '../../../../../lib/dialog';
import { STAGE_TEMPLATE_KIND } from '../../../../../lib/stage-template';
import { moment } from '../../../../../lib/orders';
import { coreApi, type Staff } from '../../../../../lib/server';
import { who } from '../../../../../lib/settings';
import { attempt, requireCustomiseReader } from '../../data';
import { Unavailable } from '../../parts';
import { itemKinds } from '../data';
import { ApprovalPolicyDraft } from '../approval-policy/draft';
import { DraftForm } from '../draft-form';
import { StageTemplateDraft } from '../stage-template/draft';
import { EnquiryLineDefaults } from '../enquiry-line-defaults';
import { CustomFieldForm } from '../field-form';
import { ItemActions, ItemStatusBadge } from '../parts';
import { JSON_BLOCK } from '../editor';

export const metadata: Metadata = { title: 'Customise' };

/** Custom fields have a form of their own (R3-25); the JSON form stays for what it lacks. */
const CUSTOM_FIELD_KIND = 'custom_field';
/** Enquiry lines start from the shipped defaults (adaptability.md §5.2.1, R3-23). */
const ENQUIRY_LINE_KIND = 'enquiry_line';
/** Kinds with an editor of their own, long enough to stay on the page (R3-21, R3-25, R3-27). */
const EDITOR_KINDS: ReadonlySet<string> = new Set([
  STAGE_TEMPLATE_KIND,
  CUSTOM_FIELD_KIND,
  APPROVAL_POLICY_KIND,
]);
/** The dialog of a new definition written as JSON. */
const NEW = 'new';
/** Where a kind's own editor sits on the page. */
const EDITOR_ANCHOR = 'new-item';

/** What a definition of this kind holds: its published schema, folded away. */
function KindSchema({ kind }: { kind: ItemKind }) {
  return (
    <Disclosure summary="What a definition of this kind holds">
      <pre className={JSON_BLOCK}>{JSON.stringify(kind.schema, null, 2)}</pre>
    </Disclosure>
  );
}

/** A kind's own editor, on the page (a stage template's, a custom field's, a policy's). */
function KindEditor({ kind, staff }: { kind: ItemKind; staff: Staff }) {
  if (kind.kind === STAGE_TEMPLATE_KIND) return <StageTemplateDraft kind={kind} />;
  if (kind.kind === APPROVAL_POLICY_KIND) return <ApprovalPolicyDraft kind={kind} staff={staff} />;
  return (
    <>
      <CustomFieldForm />
      <Disclosure summary="Write the definition as JSON instead">
        <DraftForm kind={kind} />
      </Disclosure>
    </>
  );
}

export default async function KindPage({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireCustomiseReader();
  const { kind: name } = await params;
  const query = await searchParams;
  if (!KIND_NAME.test(name)) notFound();
  const { kinds, failed } = await itemKinds(staff.token);
  if (failed) return <Unavailable title="Customise" />;
  const kind = kinds.find((k) => k.kind === name);
  if (!kind) notFound();
  const listed = await attempt(() =>
    coreApi(staff.token).GET('/admin/customise/items', { params: { query: { kind: name } } }),
  );
  const items = (listed.data?.items ?? []).filter((i) => i.status !== 'disabled');
  const page = `/settings/customise/${name}`;
  const label = `${kind.label}: in force and waiting`;
  const now = new Date();
  const drafts = mayDraft(kind, staff.permissions);
  const ownEditor = EDITOR_KINDS.has(kind.kind);
  const newLabel = `New ${kind.label.toLowerCase()}`;
  const open = drafts && !ownEditor ? openDialog(query) : undefined;
  const closeHref = dialogHref(page, query);
  const inForce = items.filter((i) => i.status === 'active').length;
  const waiting = items.filter((i) => i.status === 'draft').length;

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/customise', label: 'Customise' }}
        title={kind.label}
        lede={kind.help}
        counts={[
          { key: 'in-force', value: inForce, label: 'in force' },
          { key: 'waiting', value: waiting, label: 'waiting' },
        ]}
        actions={
          drafts ? (
            ownEditor ? (
              <Link href={`#${EDITOR_ANCHOR}`} className={opsCta('brand')}>
                {newLabel}
              </Link>
            ) : (
              <DialogLink href={dialogHref(page, query, NEW)} dialog={NEW}>
                {newLabel}
              </DialogLink>
            )
          ) : null
        }
      >
        {(name === 'automation' || name === 'webhook_endpoint') && (
          <p className={HINT}>
            {name === 'automation' ? (
              <Link href="/settings/automations/new" className={ROW_LINK}>
                Build an automation in the rule builder
              </Link>
            ) : (
              <Link href="/settings/automations/webhooks" className={ROW_LINK}>
                Add an endpoint and set its secret
              </Link>
            )}
            , with its dry run, run log and calls. The JSON form here takes the same definitions.
          </p>
        )}
      </OpsHead>
      <Flash notice={one(query.notice)} error={one(query.error) ?? listed.error} />
      <ListCard id="items" title={label}>
        {items.length === 0 ? (
          <EmptyState
            title="None yet"
            body="Nothing of this kind is defined: the shipped default applies."
          />
        ) : (
          <TableScroll label={label}>
            <table>
              <caption>{label}</caption>
              <thead>
                <tr>
                  <th scope="col">Key</th>
                  <th scope="col">State</th>
                  <th scope="col">Since</th>
                  <th scope="col">Decide</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <Link href={`${page}/${item.key}`} className={`${ROW_LINK} break-all`}>
                        {item.key}
                      </Link>{' '}
                      <span className={HINT}>revision {item.revision}</span>
                      {item.note && <span className={`block ${HINT}`}>{item.note}</span>}
                    </td>
                    <td>
                      <div className="flex flex-col items-start gap-1">
                        <ItemStatusBadge item={item} />
                        <span className={HINT}>{itemDecisionText(item)}</span>
                      </div>
                    </td>
                    <td className="min-w-40">
                      {item.validFrom
                        ? moment(item.validFrom)
                        : `Drafted by ${who(item.createdBy, staff.userId)}, ${moment(item.createdAt)}`}
                    </td>
                    <td>
                      <ItemActions
                        item={item}
                        kind={kind}
                        staff={staff}
                        returnTo={page}
                        now={now}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      {drafts && ownEditor && (
        <Surface id={EDITOR_ANCHOR} className="scroll-mt-6">
          <KindEditor kind={kind} staff={staff} />
        </Surface>
      )}
      {name === ENQUIRY_LINE_KIND && drafts && (
        <EnquiryLineDefaults
          kind={kind}
          token={staff.token}
          defined={new Set(items.map((i) => i.key))}
        />
      )}
      {/* The dialog shows it beside its form while it is open. */}
      {open !== NEW && <KindSchema kind={kind} />}
      {open === NEW && (
        <RouteDialog
          dialog={NEW}
          title={newLabel}
          description="Its key and its definition as JSON, checked against what a definition of this kind holds. Saved, it opens on its own page with its steps."
          closeHref={closeHref}
          size="lg"
        >
          <KindSchema kind={kind} />
          <DraftForm kind={kind} closeHref={closeHref} />
        </RouteDialog>
      )}
    </Page>
  );
}
