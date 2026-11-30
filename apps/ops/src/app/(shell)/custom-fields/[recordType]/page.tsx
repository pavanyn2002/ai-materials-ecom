// A record type's list by its custom fields (adaptability.md §6.1, R3-25): filters on the
// filterable fields this staff member reads (core-api's search, on the fields' indexes), a column
// per field they read, a page of 50 at a time, and the CSV export of the exportable fields. Each
// row opens the record's own page.
// In the admin's look (TF-UI-40): the filters in a card, the records in a list card with the
// count and the export over the table and the next page under it.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  Alert,
  CODE,
  ListCard,
  OpsHead,
  Page,
  Pager,
  ROW_LINK,
  TEXT_LINK,
  opsCta,
} from '../../../../components/ds';
import { Button, Card, EmptyState, ErrorState, TableScroll } from '../../../../components/kit';
import { CustomValue } from '../../../../components/custom-fields';
import { CustomFieldInput } from '../../../../components/custom-field-input';
import type { SearchParams } from '../../../../components/flash';
import {
  filterParam,
  filtersFrom,
  pageQuery,
  rangeFilter,
  recordTypeOf,
  type CustomFieldDef,
} from '../../../../lib/custom-fields';
import { errorCode, errorText } from '../../../../lib/messages';
import { can, requireStaff } from '../../../../lib/server';
import { customFieldsApi } from '../data';
import { ExportCsv } from '../export-button';

export const metadata: Metadata = { title: 'Custom fields' };

const PAGE_SIZE = 50;
const AFTER = /^[A-Za-z0-9_]{1,64}$/;

type Query = Record<string, string | string[] | undefined>;

const listOf = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value : value === undefined ? [] : [value];

/** One field's filter controls: from and to for numbers and dates, else one value. */
function FilterControls({ def, query }: { def: CustomFieldDef; query: Query }) {
  // A filter never requires a value, whatever the field does on a record.
  const loose = { ...def, validation: { ...def.validation, required: false } };
  if (rangeFilter(def)) {
    return (
      <>
        {(['min', 'max'] as const).map((bound) => (
          <CustomFieldInput
            key={bound}
            def={loose}
            id={`filter-${def.field}-${bound}`}
            name={filterParam(def.field, bound)}
            label={`${def.label}: ${bound === 'min' ? 'from' : 'to'}`}
            values={listOf(query[filterParam(def.field, bound)])}
          />
        ))}
      </>
    );
  }
  return (
    <CustomFieldInput
      def={loose}
      id={`filter-${def.field}`}
      name={filterParam(def.field)}
      label={def.type === 'multiselect' ? `${def.label}: holding each ticked` : def.label}
      values={listOf(query[filterParam(def.field)])}
    />
  );
}

export default async function CustomFieldList({
  params,
  searchParams,
}: {
  params: Promise<{ recordType: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  const { recordType } = await params;
  const record = recordTypeOf(recordType);
  if (!record || !can(staff, record.staffRead)) notFound();
  const query = await searchParams;
  const api = customFieldsApi(staff.token);
  const listed = await api.definitions(record.name);
  const title = `${record.label} by custom fields`;
  const back = { href: '/custom-fields', label: 'Custom fields' };
  const toList = (
    <Link href={record.list} className={opsCta('outline')}>
      {record.label}
    </Link>
  );
  if (!listed.data) {
    return (
      <Page>
        <OpsHead back={back} title={title} actions={toList} />
        <ErrorState
          title="Custom fields did not load"
          body={errorText(errorCode(listed.error)) ?? ''}
        />
      </Page>
    );
  }
  const fields = listed.data.fields;
  const filterable = fields.filter((f) => f.filterable);
  const { filters, problems } = filtersFrom(fields, query);
  const after = listOf(query.after)[0];
  const found =
    filters.length > 0
      ? await api.search(record.name, {
          filters,
          ...(after && AFTER.test(after) ? { after } : {}),
          limit: PAGE_SIZE,
        })
      : null;
  const records = found?.data?.records ?? [];
  const next = found?.data?.next;

  return (
    <Page>
      <OpsHead
        back={back}
        title={title}
        lede={`Filter ${record.label.toLowerCase()} by the custom fields marked filterable. Columns show each field your role reads; the export holds the fields marked exportable.`}
        actions={toList}
      />
      {problems.length > 0 && (
        <Alert tone="danger">
          <strong>Not filtered.</strong> These values do not fit their fields: {problems.join(', ')}
          .
        </Alert>
      )}
      {found?.error !== undefined && (
        <Alert tone="danger">
          <strong>Not done.</strong> {errorText(errorCode(found.error))}
        </Alert>
      )}
      <Card title="Filters">
        {filterable.length === 0 ? (
          <EmptyState
            title="No filterable field"
            body="Mark a field filterable under Customise to filter by it here."
          />
        ) : (
          <form method="get" className="flex flex-col gap-4" aria-label="Filters">
            <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {filterable.map((def) => (
                <FilterControls key={def.key} def={def} query={query} />
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit">Filter</Button>
              <Link href={`/custom-fields/${record.name}`} className={TEXT_LINK}>
                Clear the filters
              </Link>
            </div>
          </form>
        )}
      </Card>
      <ListCard
        id="results"
        title="Records"
        toolbar={
          found !== null && records.length > 0 ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink-muted" role="status">
                {records.length} on this page
              </p>
              <ExportCsv title={title} fields={fields} records={records} />
            </div>
          ) : undefined
        }
        footer={
          next ? (
            <Pager
              label="Record pages"
              links={[
                {
                  key: 'next',
                  href: `/custom-fields/${record.name}?${pageQuery(query, next)}`,
                  label: 'Next page',
                },
              ]}
            />
          ) : undefined
        }
      >
        {found === null ? (
          <EmptyState title="Choose a filter" body="Records appear once a filter is given." />
        ) : records.length === 0 ? (
          <EmptyState title="No records" body="Nothing matches every filter." />
        ) : (
          <TableScroll label={`${title}: ${records.length}`}>
            <table>
              <caption>
                {title}: {records.length}
              </caption>
              <thead>
                <tr>
                  <th scope="col">Record</th>
                  {fields.map((def) => (
                    <th key={def.key} scope="col">
                      {def.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {records.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={record.href(r.id)} className={ROW_LINK}>
                        <code className={CODE}>{r.id}</code>
                      </Link>
                    </td>
                    {fields.map((def) => (
                      <td key={def.key}>
                        <CustomValue def={def} value={r.values[def.field]} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
    </Page>
  );
}
