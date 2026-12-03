// One language (adaptability.md §9, R3-35): its status on the list and how the apps serve it, with
// its status steps; its translation pack in force (review, templates), any revision waiting for a
// second person with the coverage it would give; coverage per app and namespace with the keys
// missing; export as a spreadsheet or JSON, import, mark reviewed, and templates to Templates.
// In the admin's record look (TF-UI-40): the pack, its coverage and its import in the main
// column, the language's place on the list beside them.
import { isLanguageCode, KNOWN_LANGUAGES } from '@platform/contracts/locales';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  Alert,
  CODE,
  Facts,
  HINT,
  ListCard,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  ROW_LINK,
  STEP_FORM,
  cn,
  opsCta,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card, EmptyState, Input, TableScroll } from '../../../../../components/kit';
import {
  APP_NAMES,
  appCoverageText,
  coverageRows,
  LANGUAGE_CODE,
  LANGUAGE_STATUS,
  languageMoves,
  languageName,
  packMoves,
  percentText,
  servedStatus,
  shownApps,
  type AppsCoverage,
  type PackApp,
} from '../../../../../lib/languages';
import { moment } from '../../../../../lib/orders';
import { can, edition, type Staff } from '../../../../../lib/server';
import { mayEdit, who } from '../../../../../lib/settings';
import type { Item, ItemKind } from '../../../../../lib/customise';
import { requireSettingsReader } from '../../data';
import { itemKinds } from '../../customise/data';
import { ItemActions } from '../../customise/parts';
import { Unavailable } from '../../parts';
import { PendingButton } from '../../pending-button';
import { draftPackTemplates, markPackReviewed } from '../actions';
import { checkPack, languageSetting, packCoverage, packItems, packsOf } from '../data';
import { PackForm } from '../pack-form';
import { StatusBadge, StatusSteps, WaitingChanges } from '../parts';

export const metadata: Metadata = { title: 'Language' };

const COVERAGE = 'Coverage by namespace';
/** Missing keys listed per namespace before "and n more". */
const MISSING_SHOWN = 40;

/** A step under a card's facts, with a hairline above it. */
// i18n-ignore: class names
const STEP_BELOW = cn(STEP_FORM, 'border-t border-border pt-4');

function CoverageTable({ apps, shown }: { apps: AppsCoverage; shown: readonly PackApp[] }) {
  return (
    <TableScroll label={COVERAGE}>
      <table>
        <caption>{COVERAGE}</caption>
        <thead>
          <tr>
            <th scope="col">App</th>
            <th scope="col">Namespace</th>
            <th scope="col" data-align="end">
              Translated
            </th>
            <th scope="col" data-align="end">
              Coverage
            </th>
            <th scope="col">Missing (shows English)</th>
          </tr>
        </thead>
        <tbody>
          {coverageRows(apps, shown).map((row) => (
            <tr key={`${row.app}.${row.namespace}`} data-namespace={`${row.app}.${row.namespace}`}>
              <td>{APP_NAMES[row.app]}</td>
              <td>
                <code className={CODE}>{row.namespace}</code>
              </td>
              <td data-align="end" className="whitespace-nowrap">
                {row.translated} of {row.total}
              </td>
              <td data-align="end">{percentText(row.percent)}</td>
              <td>
                {row.missing.length === 0 ? (
                  <span className={HINT}>None</span>
                ) : (
                  <details>
                    <summary className="w-fit cursor-pointer rounded-sm font-medium text-brand-ink outline-none focus-visible:ring-3 focus-visible:ring-focus-ring">
                      {row.missing.length} {row.missing.length === 1 ? 'key' : 'keys'}
                      <span className="sr-only"> missing in {row.namespace}</span>
                    </summary>
                    <ul className="mt-2 flex flex-col gap-1">
                      {row.missing.slice(0, MISSING_SHOWN).map((key) => (
                        <li key={key}>
                          <code className={CODE}>{key}</code>
                        </li>
                      ))}
                      {row.missing.length > MISSING_SHOWN && (
                        <li className={HINT}>
                          and {row.missing.length - MISSING_SHOWN} more (see the export)
                        </li>
                      )}
                    </ul>
                  </details>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroll>
  );
}

/** A pack revision waiting for its second person, the coverage it would give, and its steps. */
async function WaitingPack({
  item,
  kind,
  staff,
  returnTo,
  now,
  shown,
}: {
  item: Item;
  kind: ItemKind | undefined;
  staff: Staff;
  returnTo: string;
  now: Date;
  shown: readonly PackApp[];
}) {
  const checked = await checkPack(staff.token, item.body);
  const would = checked.data?.coverage;
  const body = item.body as { reviewStatus?: string; reviewer?: string };
  return (
    <div className={cn(STEP_FORM, 'mt-3 border-t border-warning-border pt-3')}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <strong>Revision {item.revision}</strong>{' '}
        {body.reviewStatus === 'reviewed' ? (
          <Badge tone="success">Reviewed by {body.reviewer ?? 'the translator'}</Badge>
        ) : (
          <Badge tone="warning">Not reviewed</Badge>
        )}{' '}
        <span>
          drafted by {who(item.createdBy, staff.userId)}, {moment(item.createdAt)}
        </span>
      </p>
      {would && (
        <p>It would give: {shown.map((app) => appCoverageText(app, would[app])).join('; ')}</p>
      )}
      <ItemActions item={item} kind={kind} staff={staff} returnTo={returnTo} now={now} />
    </div>
  );
}

export default async function Language({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireSettingsReader();
  const [{ code }, query] = await Promise.all([params, searchParams]);
  if (!LANGUAGE_CODE.test(code) || !isLanguageCode(code) || code === 'en') notFound();
  const [setting, packs, coverage, kinds, view] = await Promise.all([
    languageSetting(staff.token),
    packItems(staff.token),
    packCoverage(staff.token, code),
    itemKinds(staff.token),
    edition(),
  ]);
  const shown = shownApps(view.parts);
  const { definition, drafts: listDrafts } = setting;
  if (!definition) return <Unavailable title="Language" />;
  const entry = setting.entries.find((e) => e.code === code);
  const name = languageName(code, entry?.endonym);
  const known = KNOWN_LANGUAGES[code];
  const { inForce, body, drafts } = packsOf(packs.items, code);
  const covered = coverage.data;
  const reviewStatus = covered?.reviewStatus ?? null;
  const served = entry ? servedStatus(entry, reviewStatus) : 'hidden';
  const editable = mayEdit(definition, staff.permissions) && listDrafts.length === 0;
  const moves = packMoves(staff.permissions, body, drafts.length > 0);
  const kind = kinds.kinds.find((k) => k.kind === 'translation_pack');
  const path = `/settings/languages/${code}`;
  const templates = Object.keys(body?.templates ?? {}).length;
  const now = new Date();

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/languages', label: 'Languages' }}
        title={name}
        meta={
          <>
            <code className={CODE}>{known.tag}</code>, written in {known.script}
            {known.dir === 'rtl' ? ', right to left' : ''}.
          </>
        }
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? setting.error ?? packs.error ?? coverage.error}
      />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card title="Translation pack">
            {inForce && body ? (
              <Facts
                items={[
                  {
                    key: 'in-force',
                    label: 'In force',
                    value: (
                      <>
                        Revision {inForce.revision}, since{' '}
                        {inForce.activatedAt ? moment(inForce.activatedAt) : '—'}
                      </>
                    ),
                  },
                  {
                    key: 'review',
                    label: 'Review',
                    value:
                      body.reviewStatus === 'reviewed' ? (
                        <Badge tone="success">
                          Reviewed by {body.reviewer ?? 'the translator'}
                        </Badge>
                      ) : (
                        <Badge tone="warning">Not reviewed</Badge>
                      ),
                  },
                  {
                    key: 'templates',
                    label: 'Message templates',
                    value: templates === 0 ? 'None' : templates,
                  },
                ]}
              />
            ) : (
              <p className={HINT}>
                No pack is in force: every page shows English
                {code === 'hi' || code === 'kn' ? ' or the shipped catalogue' : ''}.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <a
                className={opsCta('outline', 'sm')}
                href={`/api/languages/${code}/export?format=csv`}
              >
                Export as a spreadsheet (CSV)
              </a>
              <a
                className={opsCta('outline', 'sm')}
                href={`/api/languages/${code}/export?format=json`}
              >
                Export as JSON
              </a>
              {inForce && (
                <Link
                  href={`/settings/customise/translation_pack/${code}`}
                  className={cn(ROW_LINK, 'text-sm')}
                >
                  Every revision
                </Link>
              )}
            </div>
            {moves.review && inForce && (
              <form action={markPackReviewed} className={STEP_BELOW}>
                <input type="hidden" name="code" value={code} />
                <input type="hidden" name="revision" value={inForce.revision} />
                <Input
                  label="Reviewed by"
                  name="reviewer"
                  required
                  maxLength={120}
                  hint={`The translator who checked revision ${inForce.revision}. Marking it reviewed is a new revision a second person activates; then the language can go live.`}
                  fieldClassName="w-full sm:max-w-md"
                />
                <PendingButton size="sm">Mark reviewed</PendingButton>
              </form>
            )}
            {moves.templates && (
              <form action={draftPackTemplates} className={STEP_BELOW}>
                <input type="hidden" name="code" value={code} />
                <p className="text-sm text-ink">
                  {templates === 1 ? '1 message template' : `${templates} message templates`} in the
                  pack become drafts in Templates, to publish (and register with WhatsApp and DLT)
                  there.
                </p>
                <PendingButton size="sm" variant="secondary">
                  Draft its templates in Templates
                </PendingButton>
              </form>
            )}
            {drafts.length > 0 && (
              <Alert tone="warning" title="Waiting for a second person.">
                <p>The revision in force stays until one is activated.</p>
                {drafts.map((item) => (
                  <WaitingPack
                    key={item.id}
                    item={item}
                    kind={kind}
                    staff={staff}
                    returnTo={path}
                    now={now}
                    shown={shown}
                  />
                ))}
              </Alert>
            )}
          </Card>

          <ListCard
            id="language-coverage"
            title="Coverage"
            lede={
              covered
                ? shown.map((app) => appCoverageText(app, covered.apps[app])).join(' · ')
                : undefined
            }
          >
            {covered ? (
              <CoverageTable apps={covered.apps} shown={shown} />
            ) : (
              <EmptyState title="No pack in force" body="Import a pack to see what it covers." />
            )}
          </ListCard>

          {can(staff, 'customise:read') && (
            <Card>
              <PackForm code={code} name={name} imports={moves.import} apps={shown} />
            </Card>
          )}
        </div>

        <div className={RECORD_COLUMN}>
          <Card title="On the list">
            <Facts
              className="sm:grid-cols-1"
              items={[
                {
                  key: 'status',
                  label: 'Status',
                  value: entry ? (
                    <StatusBadge status={entry.status} />
                  ) : (
                    <span className={HINT}>Not on the list (not served)</span>
                  ),
                },
                {
                  key: 'served',
                  label: 'Served as',
                  value: (
                    <span className="flex flex-col items-start gap-1">
                      <StatusBadge status={served} />
                      <span className={HINT}>{LANGUAGE_STATUS[served].help}</span>
                    </span>
                  ),
                },
              ]}
            />
            <StatusSteps
              entry={entry ?? { code, endonym: known.endonym }}
              moves={languageMoves(entry ?? { code, status: 'hidden' }, reviewStatus, editable)}
              returnTo={path}
            />
            <WaitingChanges
              drafts={listDrafts}
              value={setting.value}
              definition={definition}
              staff={staff}
              returnTo={path}
              now={now}
            />
          </Card>
        </div>
      </div>
    </Page>
  );
}
