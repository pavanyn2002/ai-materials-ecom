// Global search (ops-operations.md §4.4, §7): people and organisations, and what a customer
// bought, each section behind its own permission. In the admin's look (TF-UI-30): the head
// says how it searched, then one card per section.
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Muted, OpsHead, Page } from '../../../components/ds';
import { one, type SearchParams } from '../../../components/flash';
import { Card, EmptyState } from '../../../components/kit';
import {
  classify,
  idPage,
  permitted,
  SECTIONS,
  sectionsFor,
  type Query,
} from '../../../lib/search';
import { can, coreApi, edition, requireStaff, type Staff } from '../../../lib/server';
import {
  CustomerSections,
  OrgsSection,
  PartiesSection,
  PeopleSection,
  ProductsSection,
  QuickJobSection,
  Streamed,
} from './sections';

export const metadata: Metadata = { title: 'Search' };

const HOW =
  'Search by phone, email, an id (usr_, org_, prj_, qjb_, mto_, prd_), part of an organisation’s name, GSTIN or PAN, or part of a product’s title, brand or slug, or its exact SKU. People cannot be searched by name yet.';

const LOOKED_UP: Record<Query['kind'], string> = {
  short: '',
  id: 'Looked up by id.',
  phone: 'Looked up as a phone number.',
  email: 'Looked up as an email address.',
  text: 'Matched against organisation names, GSTINs and PANs, and product titles, brands, slugs and SKUs.',
};

/** An organisation id that is a vendor or seller opens its Network page. */
async function isParty(staff: Staff, orgId: string): Promise<boolean> {
  if (!can(staff, 'network:read')) return false;
  const res = await coreApi(staff.token)
    .GET('/admin/network/parties/{orgId}', { params: { path: { orgId } } })
    .catch(() => null);
  return Boolean(res?.data);
}

export default async function SearchPage({ searchParams }: { searchParams: SearchParams }) {
  const [staff, { parts }] = await Promise.all([requireStaff(), edition()]);
  const raw = (one((await searchParams).q) ?? '').trim();
  const query = classify(raw);
  if (query.kind === 'short') {
    return (
      <Page>
        <Card>
          <EmptyState title="Search Ops" body={`Type at least two characters. ${HOW}`} />
        </Card>
      </Page>
    );
  }
  if (query.kind === 'id') {
    const page = idPage(query.prefix, query.id, parts);
    if (page) redirect(page);
    if (query.prefix === 'org' && (await isParty(staff, query.id))) {
      redirect(`/queues/network/${query.id}`);
    }
  }
  let { shown, hidden } = permitted(sectionsFor(query, parts), staff.permissions);
  // A phone or email finds the person first: without that, nothing else can be looked up.
  if ((query.kind === 'phone' || query.kind === 'email') && !shown.includes('people')) {
    hidden = [
      ...hidden,
      ...shown.map((s) => `${SECTIONS[s].label} (needs users:read to find the person)`),
    ];
    shown = [];
  }
  return (
    <Page>
      <OpsHead title={`Results for “${raw}”`} lede={`${LOOKED_UP[query.kind]} ${HOW}`} />
      {hidden.length > 0 && <Muted>Not shown for your role: {hidden.join('; ')}.</Muted>}
      {shown.length === 0 ? (
        <Card>
          <EmptyState title="Nothing to search here" body={HOW} />
        </Card>
      ) : (
        <Results staff={staff} query={query} shown={shown} />
      )}
    </Page>
  );
}

function Results({
  staff,
  query,
  shown,
}: {
  staff: Staff;
  query: Exclude<Query, { kind: 'short' }>;
  shown: ReturnType<typeof permitted>['shown'];
}) {
  if (query.kind === 'text' || (query.kind === 'id' && query.prefix === 'org')) {
    const q = query.kind === 'text' ? query.text : query.id;
    return (
      <>
        {shown.includes('orgs') && (
          <Streamed section="orgs">
            <OrgsSection staff={staff} q={q} />
          </Streamed>
        )}
        {shown.includes('parties') && (
          <Streamed section="parties">
            <PartiesSection staff={staff} q={q} />
          </Streamed>
        )}
        {query.kind === 'text' && shown.includes('products') && (
          <Streamed section="products">
            <ProductsSection staff={staff} q={q} />
          </Streamed>
        )}
      </>
    );
  }
  if (query.kind === 'id' && query.prefix === 'qjb') {
    return (
      <Streamed section="quickJobs">
        <QuickJobSection staff={staff} id={query.id} />
      </Streamed>
    );
  }
  if (query.kind === 'id' && query.prefix === 'usr' && !shown.includes('people')) {
    return <CustomerSections staff={staff} customerId={query.id} shown={shown} />;
  }
  const lookup =
    query.kind === 'phone'
      ? { phone: query.phone }
      : query.kind === 'email'
        ? { email: query.email }
        : { userId: query.id };
  return (
    <Streamed section="people">
      <PeopleSection staff={staff} lookup={lookup} shown={shown} />
    </Streamed>
  );
}
