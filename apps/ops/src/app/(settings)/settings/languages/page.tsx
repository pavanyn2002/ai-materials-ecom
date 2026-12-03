// Languages (adaptability.md §9, R3-35): the list the website and Pro are read in, each language
// with its status on the list, how the apps serve it (D42: a language added here is served as a
// draft until a reviewed pack of it is in force) and its pack's coverage; adding a language; a
// change of the list waiting for its second person. Each language opens its pack page.
// In the admin's look (TF-UI-40): the head, the languages in a list card, adding one in a
// card.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  CODE,
  HINT,
  ListCard,
  OpsHead,
  Page,
  ROW_LINK,
  STEP_FORM,
} from '../../../../components/ds';
import { Badge, Card, EmptyState, Select, TableScroll } from '../../../../components/kit';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import {
  addableLanguages,
  APP_NAMES,
  LANGUAGE_STATUS,
  languageMoves,
  languageName,
  percentText,
  servedStatus,
  shownApps,
} from '../../../../lib/languages';
import { edition } from '../../../../lib/server';
import { mayEdit } from '../../../../lib/settings';
import { requireSettingsReader } from '../data';
import { Unavailable } from '../parts';
import { PendingButton } from '../pending-button';
import { setLanguageStatus } from './actions';
import { languageSetting, packCoverage } from './data';
import { StatusBadge, StatusSteps, WaitingChanges } from './parts';

export const metadata: Metadata = { title: 'Languages' };

const LABEL = 'Languages on the list';
const PATH = '/settings/languages';

export default async function Languages({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireSettingsReader();
  const query = await searchParams;
  const [setting, view] = await Promise.all([languageSetting(staff.token), edition()]);
  const shown = shownApps(view.parts);
  // A Materials deployment has no Pro app: the page speaks of the website alone.
  const readIn = shown.includes('pro') ? 'the website and Pro are' : 'the website is';
  const { definition, entries, drafts } = setting;
  if (!definition) return <Unavailable title="Languages" />;
  const coverages = new Map(
    await Promise.all(
      entries
        .filter((e) => e.code !== 'en')
        .map(async (e) => [e.code, (await packCoverage(staff.token, e.code)).data] as const),
    ),
  );
  const edits = mayEdit(definition, staff.permissions);
  const editable = edits && drafts.length === 0;
  const addable = addableLanguages(setting.value);
  const now = new Date();

  return (
    <Page>
      <OpsHead
        title="Languages"
        lede={`The languages ${readIn} read in. Each change of the list is activated by a second person. A language added here is served as a draft until its translation pack is marked reviewed by the translator and in force; then it can go live.`}
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? setting.error} />
      <WaitingChanges
        drafts={drafts}
        value={setting.value}
        definition={definition}
        staff={staff}
        returnTo={PATH}
        now={now}
      />
      <ListCard id="languages-list" title={LABEL}>
        {entries.length === 0 ? (
          <EmptyState title="Not loaded" body="This did not load; the message above says why." />
        ) : (
          <TableScroll label={LABEL}>
            <table>
              <caption>{LABEL}</caption>
              <thead>
                <tr>
                  <th scope="col">Language</th>
                  <th scope="col">On the list</th>
                  <th scope="col">Served as</th>
                  <th scope="col">Translation pack</th>
                  <th scope="col">Steps</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const coverage = coverages.get(entry.code) ?? null;
                  const served = servedStatus(entry, coverage?.reviewStatus ?? null);
                  const name = languageName(entry.code, entry.endonym);
                  return (
                    <tr key={entry.code} data-language={entry.code}>
                      <td>
                        {entry.code === 'en' ? (
                          <span className="font-semibold">{name}</span>
                        ) : (
                          <Link href={`${PATH}/${entry.code}`} className={ROW_LINK}>
                            {name}
                          </Link>
                        )}
                        <span className={`mt-1 block ${HINT}`}>
                          <code className={CODE}>{entry.tag}</code>
                        </span>
                      </td>
                      <td>
                        <StatusBadge status={entry.status} />
                      </td>
                      <td>
                        <StatusBadge status={served} />
                        <span className={`mt-1 block ${HINT}`}>{LANGUAGE_STATUS[served].help}</span>
                      </td>
                      <td>
                        {entry.code === 'en' ? (
                          <span className={HINT}>The catalogues’ own text</span>
                        ) : coverage ? (
                          <div className="flex flex-col items-start gap-1">
                            {shown.map((app) => (
                              <span key={app} className="whitespace-nowrap">
                                {APP_NAMES[app]} {percentText(coverage.apps[app].percent)}
                              </span>
                            ))}
                            {coverage.reviewStatus === 'reviewed' ? (
                              <Badge tone="success">Reviewed</Badge>
                            ) : (
                              <Badge tone="warning">Not reviewed</Badge>
                            )}
                          </div>
                        ) : (
                          <span className={HINT}>No pack in force</span>
                        )}
                      </td>
                      <td>
                        <StatusSteps
                          entry={entry}
                          moves={languageMoves(entry, coverage?.reviewStatus ?? null, editable)}
                          returnTo={PATH}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      {edits && addable.length > 0 && (
        <Card title="Add a language">
          {drafts.length > 0 ? (
            <p className={HINT}>
              Decide the change waiting first; one change of the list waits at a time.
            </p>
          ) : (
            <form action={setLanguageStatus} className={STEP_FORM}>
              <input type="hidden" name="status" value="draft" />
              <input type="hidden" name="returnTo" value={PATH} />
              <Select
                label="Language"
                name="code"
                required
                placeholder="Choose a language"
                options={addable}
                hint="From English and the Eighth Schedule’s languages. It is added as a draft: readable at its own address, kept out of search engines."
                fieldClassName="w-full sm:max-w-md"
              />
              <PendingButton>Add as a draft language</PendingButton>
            </form>
          )}
        </Card>
      )}
    </Page>
  );
}
