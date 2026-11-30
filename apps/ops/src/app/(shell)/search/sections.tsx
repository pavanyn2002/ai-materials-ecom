// Search's sections (ops-operations.md §4.4, §7): each asks its own module, behind its own
// permission, and streams in on its own; one failing shows its error without hiding the others.
// In the admin's look (TF-UI-30): a white card per section, its table flush.
import { Skeleton } from '@brand/site-ui';
import { Suspense, type ReactNode } from 'react';
import { Card, ErrorState } from '../../../components/kit';
import {
  orderResult,
  orgResult,
  partyResult,
  productResult,
  projectResult,
  quickJobResult,
  SECTIONS,
  userResult,
  type ResultRow,
  type Section,
} from '../../../lib/search';
import { can, coreApi, identity, type Staff } from '../../../lib/server';
import { ResultTable } from './results';

/** At most this many people's records are listed for one phone or email. */
const MAX_PEOPLE = 3;

type Rows = ResultRow[] | { failed: string };

/** A module's answer as rows (none for a 404), or what went wrong, a thrown error included. */
async function rowsOf<T>(
  call: () => Promise<{ data?: T; response: Response }>,
  map: (data: T) => ResultRow[],
): Promise<Rows> {
  try {
    const res = await call();
    if (res.data) return map(res.data);
    return res.response.status === 404 ? [] : { failed: `HTTP ${res.response.status}` };
  } catch (error) {
    return { failed: error instanceof Error ? error.message : 'unreachable' };
  }
}

function SectionCard({ section, rows, note }: { section: Section; rows: Rows; note?: string }) {
  const label = SECTIONS[section].label;
  return (
    <Card title={label} description={note} flush>
      {'failed' in rows ? (
        <div className="p-5">
          <ErrorState
            title={`${label} did not load`}
            body="The other sections are unaffected. Search again in a moment."
            reference={rows.failed}
          />
        </div>
      ) : (
        <ResultTable caption={`Matching ${label.toLowerCase()}`} rows={rows} />
      )}
    </Card>
  );
}

/** Streams a section in on its own, with a placeholder meanwhile. */
export function Streamed({ section, children }: { section: Section; children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <Card title={SECTIONS[section].label}>
          <div aria-hidden="true" className="flex flex-col gap-2">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/5" />
          </div>
        </Card>
      }
    >
      {children}
    </Suspense>
  );
}

export async function OrgsSection({ staff, q }: { staff: Staff; q: string }) {
  const rows = await rowsOf(
    () => identity(staff.token).GET('/admin/orgs', { params: { query: { q } } }),
    (d) => d.orgs.map((o) => orgResult(o, can(staff, 'network:read'))),
  );
  return <SectionCard section="orgs" rows={rows} note="From Identity, by name." />;
}

export async function PartiesSection({ staff, q }: { staff: Staff; q: string }) {
  const rows = await rowsOf(
    () => coreApi(staff.token).GET('/admin/network/parties', { params: { query: { q } } }),
    (d) => d.parties.map(partyResult),
  );
  return (
    <SectionCard section="parties" rows={rows} note="By legal name, or the exact GSTIN or PAN." />
  );
}

/** Products by part of the title, brand or slug, or an exact SKU (marketplace-operations.md §4). */
export async function ProductsSection({ staff, q }: { staff: Staff; q: string }) {
  const rows = await rowsOf(
    () => coreApi(staff.token).GET('/admin/catalogue/products', { params: { query: { q } } }),
    (d) => d.products.map(productResult),
  );
  return (
    <SectionCard
      section="products"
      rows={rows}
      note="By title, brand or slug, or the exact SKU; the 50 most recently changed."
    />
  );
}

export async function QuickJobSection({ staff, id }: { staff: Staff; id: string }) {
  const rows = await rowsOf(
    () => coreApi(staff.token).GET('/admin/quick-jobs/{id}', { params: { path: { id } } }),
    (job) => [quickJobResult(job)],
  );
  return <SectionCard section="quickJobs" rows={rows} />;
}

/** A customer's projects, quick jobs and materials orders, each section on its own. */
export function CustomerSections({
  staff,
  customerId,
  shown,
}: {
  staff: Staff;
  customerId: string;
  shown: readonly Section[];
}) {
  const api = coreApi(staff.token);
  const query = { params: { query: { customerId } } };
  return (
    <>
      {shown.includes('projects') && (
        <Streamed section="projects">
          <Customer
            section="projects"
            customerId={customerId}
            rows={rowsOf(
              () => api.GET('/admin/projects', query),
              (d) => d.projects.map(projectResult),
            )}
          />
        </Streamed>
      )}
      {shown.includes('quickJobs') && (
        <Streamed section="quickJobs">
          <Customer
            section="quickJobs"
            customerId={customerId}
            rows={rowsOf(
              () => api.GET('/admin/quick-jobs', query),
              (d) => d.jobs.map(quickJobResult),
            )}
          />
        </Streamed>
      )}
      {shown.includes('orders') && (
        <Streamed section="orders">
          <Customer
            section="orders"
            customerId={customerId}
            rows={rowsOf(
              () => api.GET('/admin/materials-orders', query),
              (d) => d.orders.map(orderResult),
            )}
          />
        </Streamed>
      )}
    </>
  );
}

async function Customer({
  section,
  customerId,
  rows,
}: {
  section: Section;
  customerId: string;
  rows: Promise<Rows>;
}) {
  return <SectionCard section={section} rows={await rows} note={`Customer ${customerId}`} />;
}

/** The person a phone, email or user id finds, then what they bought. */
export async function PeopleSection({
  staff,
  lookup,
  shown,
}: {
  staff: Staff;
  lookup: { userId: string } | { phone: string } | { email: string };
  shown: readonly Section[];
}) {
  const knownId = 'userId' in lookup ? lookup.userId : null;
  let people: Rows = [];
  if (shown.includes('people')) {
    people = await rowsOf(
      () => identity(staff.token).GET('/admin/users', { params: { query: lookup } }),
      (d) => d.users.map(userResult),
    );
  }
  const ids = knownId ? [knownId] : 'failed' in people ? [] : people.map((p) => p.id);
  return (
    <>
      {shown.includes('people') && (
        <SectionCard section="people" rows={people} note="Exact match on a verified contact." />
      )}
      {ids.slice(0, MAX_PEOPLE).map((customerId) => (
        <CustomerSections key={customerId} staff={staff} customerId={customerId} shown={shown} />
      ))}
    </>
  );
}
