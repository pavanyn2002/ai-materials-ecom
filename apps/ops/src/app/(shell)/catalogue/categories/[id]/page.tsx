// One category of the catalogue: what its products must match to stand in for each other, the
// installation the cart offers with them, and its facts.
// In the admin's record look (TF-UI-40): its forms in the main column, its facts beside them.
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CODE,
  Facts,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card, EmptyState } from '../../../../../components/kit';
import { bisText, categoryPaths, CATEGORY_ID } from '../../../../../lib/catalogue';
import { moment } from '../../../../../lib/orders';
import { installationOf, quickJobPackages } from '../../../../../lib/installation';
import { can, coreApi, edition, requireStaff } from '../../../../../lib/server';
import { attributeNote, categoryAttributes, specKeysText } from '../../../../../lib/spec-keys';
import { categoriesOf } from '../../data';
import { InstallationForm } from '../installation';
import { SpecKeysForm } from '../spec-keys';
import { dialogHref, openDialog } from '../../../../../lib/dialog';
import { ARCHIVE_DIALOG, ArchiveDialog, StatusButton } from './status-actions';

export const metadata: Metadata = { title: 'Category' };

const BACK = { href: '/catalogue/categories', label: 'Categories' };

export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: SearchParams;
}) {
  const [staff, { parts }] = await Promise.all([requireStaff(), edition()]);
  if (!can(staff, 'catalogue:read')) notFound();
  // A category's installation is a quick-job package (editions.md §5 L1): Combined only.
  const hasInstallation = parts['link.installations'];
  const { id } = await params;
  if (!CATEGORY_ID.test(id)) notFound();
  const query = await searchParams;
  const categories = await categoriesOf(staff);
  const category = categories.find((c) => c.id === id);
  if (!category) {
    return (
      <Page>
        <OpsHead back={BACK} title="Category" />
        <Card>
          <EmptyState title="No such category" body={`No category has the id ${id}.`} />
        </Card>
      </Page>
    );
  }
  const attributes = categoryAttributes(categories, id);
  const listed = hasInstallation
    ? await coreApi(staff.token).GET('/admin/catalogue/packages')
    : { data: undefined };
  const offered = quickJobPackages(listed.data?.packages ?? []);
  // Its own package stays a choice when it is not offered now, so Save never clears it unasked.
  const own = category.installationPackageId;
  const ownPackage = own ? listed.data?.packages.find((p) => p.id === own) : undefined;
  const packages =
    own && !offered.some((p) => p.id === own)
      ? [
          ...offered,
          {
            id: own,
            name: `${ownPackage?.name ?? own} (not offered now)`,
            unit: ownPackage?.unit ?? '',
          },
        ]
      : offered;
  // What it inherits when it names none (installation.md Q1).
  const fromParent = category.parentId ? installationOf(categories, category.parentId) : null;
  const inherited = fromParent && {
    packageName:
      listed.data?.packages.find((p) => p.id === fromParent.packageId)?.name ?? 'a package',
    categoryName: categories.find((c) => c.id === fromParent.fromId)?.name ?? 'its parent',
  };
  const path = categoryPaths(categories).get(id) ?? category.name;
  // FS-05: activate, or archive after a confirmation (catalogue.md §3).
  const canManage = can(staff, 'catalogue:manage');
  const here = `/catalogue/categories/${id}`;
  const closeHref = dialogHref(here, query);
  return (
    <Page>
      <OpsHead
        back={BACK}
        title={path}
        actions={
          canManage ? (
            <StatusButton
              categoryId={id}
              status={category.status}
              archiveHref={dialogHref(here, query, ARCHIVE_DIALOG)}
            />
          ) : undefined
        }
        meta={
          <>
            <code className={CODE}>{category.slug}</code> ·{' '}
            <code className={CODE}>{category.id}</code>
          </>
        }
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <SpecKeysForm
            categoryId={id}
            attributes={attributes}
            specKeys={category.specKeys}
            canManage={can(staff, 'catalogue:manage')}
          />
          {hasInstallation ? (
            <InstallationForm
              categoryId={id}
              packages={packages}
              unread={!listed.data}
              current={category.installationPackageId}
              inherited={inherited}
              canManage={can(staff, 'catalogue:manage')}
            />
          ) : null}
        </div>
        <aside className={RECORD_COLUMN} aria-label="Category">
          <Card title="Category">
            <Facts
              className="xl:grid-cols-1"
              items={[
                {
                  key: 'state',
                  label: 'State',
                  value: (
                    <Badge tone={category.status === 'active' ? 'success' : 'neutral'}>
                      {category.status === 'active' ? 'Active' : 'Archived'}
                    </Badge>
                  ),
                },
                // FG-04: the BIS mark its products need, from the category or the settings.
                { key: 'bis', label: 'BIS mark', value: bisText(category.bis) },
                {
                  key: 'match',
                  label: 'Interchangeable when these match',
                  value: specKeysText(category.specKeys, attributes),
                },
                {
                  key: 'attributes',
                  label: 'Attributes',
                  value:
                    attributes.length === 0 ? (
                      'None'
                    ) : (
                      <ul className="flex flex-col gap-1">
                        {attributes.map((a) => {
                          const note = attributeNote(a);
                          return (
                            <li key={a.key}>
                              {a.label}
                              {note ? (
                                <span className="font-normal text-ink-muted"> · {note}</span>
                              ) : null}
                            </li>
                          );
                        })}
                      </ul>
                    ),
                },
                { key: 'changed', label: 'Last change', value: moment(category.updatedAt) },
              ]}
            />
          </Card>
        </aside>
      </div>
      {canManage && category.status === 'active' && openDialog(query) === ARCHIVE_DIALOG ? (
        <ArchiveDialog categoryId={id} name={category.name} closeHref={closeHref} />
      ) : null}
    </Page>
  );
}
