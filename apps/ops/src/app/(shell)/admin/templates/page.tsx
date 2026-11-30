// Platform templates (templates.md §3): messages, plans, contracts, checklists, macros and views
// the platform provides. In the admin's list look (TF-UI-31): the templates in a list card,
// filtered by type in its toolbar; each opens its own editor page (Ops adds
// none here).
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { CODE, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Button, EmptyState, Select, TableScroll } from '../../../../components/kit';
import { errorCode } from '../../../../lib/messages';
import { moment } from '../../../../lib/orders';
import { can, coreApi, requireStaff } from '../../../../lib/server';
import { TEMPLATE_TYPES } from '../../../../lib/templates';

export const metadata: Metadata = { title: 'Platform templates' };

type TemplateType = (typeof TEMPLATE_TYPES)[number];
const isType = (value: string | undefined): value is TemplateType =>
  (TEMPLATE_TYPES as readonly string[]).includes(value ?? '');
const typeLabel = (type: string) => type.replace('_', ' ');

export default async function TemplatesPage({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireStaff();
  if (!can(staff, 'templates:read')) notFound();
  const query = await searchParams;
  const type = one(query.type);
  const res = await coreApi(staff.token).GET('/v1/platform/templates', {
    params: { query: isType(type) ? { type } : {} },
  });
  const templates = res.data?.templates ?? [];
  const unpublished = templates.filter((t) => t.publishedVersion === null).length;

  return (
    <Page>
      <OpsHead
        title="Platform templates"
        lede="Messages, plans, contracts, checklists, macros and views the platform provides. Edit a draft, preview it, then publish; a published version never changes."
        counts={[
          { key: 'templates', value: templates.length, label: 'templates' },
          { key: 'unpublished', value: unpublished, label: 'not published' },
        ]}
      />
      <Flash error={res.error ? errorCode(res.error) : undefined} />
      <ListCard
        toolbar={
          <form
            method="get"
            aria-label="Filter templates"
            className="flex w-full flex-wrap items-end gap-3"
          >
            <Select
              label="Type"
              name="type"
              defaultValue={isType(type) ? type : ''}
              placeholder="Every type"
              options={TEMPLATE_TYPES.map((t) => ({ value: t, label: typeLabel(t) }))}
              fieldClassName="w-full sm:w-56"
            />
            <Button type="submit" variant="secondary">
              Show
            </Button>
          </form>
        }
      >
        {templates.length === 0 ? (
          <EmptyState title="No templates" body="None of this type yet." />
        ) : (
          <TableScroll label={`Platform templates: ${templates.length}`}>
            <table>
              <caption>Platform templates: {templates.length}</caption>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Type</th>
                  <th scope="col">Key</th>
                  <th scope="col">Published</th>
                  <th scope="col">Latest</th>
                  <th scope="col">Updated</th>
                </tr>
              </thead>
              <tbody>
                {templates.map((t) => (
                  <tr key={t.id}>
                    <td>
                      <Link href={`/admin/templates/${t.id}`} className={ROW_LINK}>
                        {t.name}
                      </Link>
                    </td>
                    <td>{typeLabel(t.type)}</td>
                    <td>
                      <code className={CODE}>{t.key}</code>
                    </td>
                    <td>
                      {t.publishedVersion === null ? (
                        <Badge tone="warning">Not published</Badge>
                      ) : (
                        `Version ${t.publishedVersion}`
                      )}
                    </td>
                    <td>Version {t.latestVersion}</td>
                    <td>{moment(t.updatedAt)}</td>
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
