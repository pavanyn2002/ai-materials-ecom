// Features (docs/design/platform-mode.md §4, §6; TV-01, TP-00): the deployment mode this
// deployment started in (read-only: it is the environment's), what the mode turns on, the settings
// whose default depends on it, and every optional feature with its defaults per mode, its value,
// what it needs, and a switch. A business's own value is set on the setting's page. Beside the mode,
// the edition (editions.md §4.1): which product this deployment is, read-only; features of a
// product it leaves out are off in this edition, and only its partner kinds may be opened.
import type { Metadata } from 'next';
import Link from 'next/link';
import { HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Badge, Card, Input, Select, TableScroll } from '../../../../components/kit';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import {
  EDITION_HELP,
  EDITION_NAMES,
  editionStateOf,
  gateName,
  MODE_HELP,
  MODE_NAMES,
  onText,
  partnerKinds,
  warningsOf,
  type FeaturesPage,
  type PlatformPage,
} from '../../../../lib/features';
import { can, coreApi } from '../../../../lib/server';
import { mayEdit, valueText } from '../../../../lib/settings';
import { attempt, registry, requireSettingsReader } from '../data';
import { Unavailable } from '../parts';
import { PendingButton } from '../pending-button';
import { openPartner, switchFeature } from './actions';

export const metadata: Metadata = { title: 'Features' };

export default async function Features({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireSettingsReader();
  const query = await searchParams;
  const [features, platform, { definitions }] = await Promise.all([
    attempt<FeaturesPage>(() => coreApi(staff.token).GET('/admin/features')),
    attempt<PlatformPage>(() => coreApi(staff.token).GET('/admin/platform')),
    registry(staff.token),
  ]);
  if (!features.data || !platform.data) return <Unavailable title="Features" />;
  const page = features.data;
  const labelOf = (key: string) => page.catalogue.find((f) => f.key === key)?.label ?? key;
  const editable = new Set(
    definitions.filter((d) => mayEdit(d, staff.permissions)).map((d) => d.key),
  );
  const kinds = partnerKinds(page.parts);

  return (
    <Page>
      <OpsHead
        title="Features"
        lede="What this deployment offers. The mode is set when the services start and is shown here only; each optional feature is a setting you switch here, or per business on its setting’s page."
      />
      <Flash notice={one(query.notice)} error={one(query.error) ?? features.error} />
      <Card title={`Deployment mode: ${MODE_NAMES[page.mode]}`} id="mode">
        <p>{MODE_HELP[page.mode]}</p>
        <p className={HINT}>
          Changing it is a restart with PLATFORM_MODE set for every service. It hides and refuses
          what it turns off; it deletes nothing.
        </p>
        <TableScroll label="What the mode turns on">
          <table>
            <caption>What each mode turns on</caption>
            <thead>
              <tr>
                <th scope="col">Feature</th>
                <th scope="col">{MODE_NAMES.saas}</th>
                <th scope="col">{MODE_NAMES.company}</th>
                <th scope="col">Here</th>
              </tr>
            </thead>
            <tbody>
              {platform.data.table.map((row) => (
                <tr key={row.feature} data-gate={row.feature}>
                  <td>{gateName(row.feature)}</td>
                  <td>{onText(row.saas)}</td>
                  <td>{onText(row.company)}</td>
                  <td>
                    <Badge tone={page.features[row.feature] ? 'success' : 'neutral'}>
                      {onText(page.features[row.feature] === true)}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableScroll>
        {platform.data.modeDefaults.length > 0 && (
          <ul className="mt-3 flex flex-col gap-1">
            {platform.data.modeDefaults.map((d) => (
              <li key={d.key}>
                {d.label}: {String(d.defaults.saas)} for a marketplace,{' '}
                {String(d.defaults.company ?? d.defaults.saas)} for a company; now {String(d.value)}
                .
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={`Edition: ${EDITION_NAMES[page.edition]}`} id="edition">
        <p>{EDITION_HELP[page.edition]}</p>
        <p className={HINT}>
          Changing it is a restart with PLATFORM_EDITION set for every service. It hides and refuses
          the other product; it deletes nothing, and every table stays.
        </p>
      </Card>
      <ListCard id="features-list" title="Optional features">
        <TableScroll label="Optional features">
          <table>
            <caption>Optional features</caption>
            <thead>
              <tr>
                <th scope="col">Feature</th>
                <th scope="col">Default (marketplace / company)</th>
                <th scope="col">Now</th>
                <th scope="col">Switch</th>
              </tr>
            </thead>
            <tbody>
              {page.catalogue.map((f) => {
                const state = editionStateOf(f, page.parts);
                const warnings = warningsOf(f, labelOf);
                const switchable =
                  state.inEdition && f.gateOn && f.immediate && editable.has(f.key);
                return (
                  <tr key={f.key} id={f.key} data-feature={f.key}>
                    <td>
                      <span className="font-semibold">{f.label}</span>
                      <span className={`mt-1 block ${HINT}`}>{f.does}</span>
                      <span className={`mt-1 block ${HINT}`}>
                        {f.group}
                        {f.businessOverride ? ' · a business may have its own value' : ''}
                        {f.gate ? ` · needs “${gateName(f.gate)}”` : ''}
                      </span>
                      {warnings.map((w) => (
                        <span key={w} className={`mt-1 block ${HINT}`} data-slot="feature-warning">
                          ⚠ {w}
                        </span>
                      ))}
                    </td>
                    <td>
                      {valueText({ kind: 'boolean' }, f.defaults.saas)} /{' '}
                      {valueText({ kind: 'boolean' }, f.defaults.company)}
                    </td>
                    <td>
                      <Badge tone={state.tone}>{state.word}</Badge>
                    </td>
                    <td>
                      {switchable ? (
                        <form action={switchFeature}>
                          <input type="hidden" name="key" value={f.key} />
                          <input type="hidden" name="on" value={String(!f.value)} />
                          <PendingButton>{f.value ? 'Switch off' : 'Switch on'}</PendingButton>
                          {f.approval === 'two' && (
                            <span className={`mt-1 block ${HINT}`}>
                              A second person activates it.
                            </span>
                          )}
                        </form>
                      ) : (
                        <Link href={`/settings/history/${f.key}`} className={ROW_LINK}>
                          On its setting’s page
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      </ListCard>
      {can(staff, 'orgs:manage') && kinds.length > 0 && (
        <Card title="Open a partner’s business" id="open-partner">
          <p className={HINT}>
            {page.features.partnerSelfOnboarding
              ? 'Vendors and sellers may also sign themselves up here.'
              : 'In this mode vendors and sellers are invited: open their business and its owner gets the invitation.'}
          </p>
          <form action={openPartner} className="flex flex-col items-start gap-3">
            <Select label="Kind" name="kind" required options={kinds} />
            <Input
              label="Business name"
              name="displayName"
              required
              minLength={2}
              maxLength={120}
            />
            <Input
              label="Owner’s mobile or email"
              name="contact"
              required
              maxLength={320}
              hint="The invitation goes here; they accept it after signing in with it."
            />
            <PendingButton>Open and invite</PendingButton>
          </form>
        </Card>
      )}
    </Page>
  );
}
