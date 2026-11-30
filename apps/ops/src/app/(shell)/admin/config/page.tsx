// Configuration (R2-75): the brand's names and legal entity as Settings hold them, with the way to
// each Brand group; this environment's domains, read only; and the pages of the configuration that
// is not brand. In the admin's look (TF-UI-40): the head with the environment, three cards.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, Facts, HINT, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Badge, Card } from '../../../../components/kit';
import { runtimeBrand } from '../../../../lib/brand';
import { can, config, edition, requireStaff } from '../../../../lib/server';
import { modulesFor } from '../../../../modules';

export const metadata: Metadata = { title: 'Configuration' };

/** Configuration that is not brand, each on its own page (shown when the module is). */
const ELSEWHERE: Record<string, string> = {
  pricing: 'Commission, platform fees, GST rates and trade tiers, with a preview',
  'rate-cards': 'Platform rates per work item and city',
  templates: 'Messages, plans, contracts, checklists, macros and views',
  slas: 'The time limits each module works to',
};

/** The Settings console's Brand groups (R2-75: the brand is settings now). */
const BRAND_GROUPS = [
  ['/settings/brand-names', 'Names'],
  ['/settings/brand-words', 'Tagline and description'],
  ['/settings/brand-legal-entity', 'Legal entity on invoices'],
  ['/settings/brand-contact', 'Contact and email sender'],
  ['/settings/brand-grievance-officer', 'Grievance officer'],
  ['/settings/brand-colours', 'Colours'],
] as const;

export default async function ConfigPage() {
  const staff = await requireStaff();
  if (!can(staff, 'config:read')) notFound();
  const env = config().APP_ENV;
  // Domains stay deployment config; the brand is read as the apps read it.
  const brand = await runtimeBrand();
  const domains = brand.domains[env];
  return (
    <Page>
      <OpsHead
        title="Configuration"
        eyebrow={<Badge tone="info">{env}</Badge>}
        lede="The brand is in Settings, where it changes without a release. Domains are deployment configuration and read only here."
      />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 2xl:grid-cols-3">
        <Card title="Brand" description="Names people see, and the legal entity on invoices.">
          <Facts
            items={[
              { key: 'product', label: 'Product', value: brand.names.product },
              { key: 'entity', label: 'Legal entity', value: brand.legal.entityName },
              {
                key: 'gstin',
                label: 'GSTIN',
                value: <code className={CODE}>{brand.legal.gstin}</code>,
              },
            ]}
          />
          <ul className="flex flex-col gap-2 border-t border-border pt-4 text-sm">
            {BRAND_GROUPS.map(([href, label]) => (
              <li key={href}>
                <Link href={href} className={ROW_LINK}>
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Domains" description={`Where each app lives in ${env}.`}>
          <Facts
            items={Object.entries(domains).map(([app, url]) => ({
              key: app,
              label: app,
              value: <code className={CODE}>{url}</code>,
            }))}
          />
        </Card>
        <Card title="Pricing, templates and SLAs" description="Each has its own page.">
          <ul className="flex flex-col gap-3 text-sm">
            {modulesFor(staff.permissions, (await edition()).parts)
              .filter((module) => module.key in ELSEWHERE)
              .map((module) => (
                <li key={module.key} className="flex flex-col gap-0.5">
                  <Link href={module.href} className={`w-fit ${ROW_LINK}`}>
                    {module.label}
                  </Link>
                  <span className={HINT}>{ELSEWHERE[module.key]}</span>
                </li>
              ))}
          </ul>
        </Card>
      </div>
    </Page>
  );
}
