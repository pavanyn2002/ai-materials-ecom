// Bulk upload (seller-hub.md §4.1): a template per category, then the file, its dry run with a
// report per row, and apply. Rows match the canonical catalogue by SKU, then barcode, then brand
// and model; matched rows become offers through R1-12's file sync, and a row that matched no
// product may be proposed for the catalogue (Q6, marketplace-operations.md §2). In the app's look
// (TF-UI-40): what blocks the upload first, then a panel per step.
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  Alert,
  CODE,
  Facts,
  HUB_CONTROL,
  HubHead,
  Muted,
  Page,
  Panel,
  TEXT_LINK,
  TOOLBAR_FIELD,
  hubCta,
} from '../../../../components/ds';
import { DownloadIcon } from '../../../../components/icons';
import { catalogueTree, categories, locations } from '../../../../lib/api';
import { categoryRows, templateChoices, type CategoryRow } from '../../../../lib/categories';
import { CATEGORY_ID } from '../../../../lib/paths';
import { coreApi, requireSeller } from '../../../../lib/session';
import { attributeGuide, COLUMN_GUIDE, templateColumns } from '../../../../lib/template';
import type { LocationView, TemplateView } from '../../../../lib/types';
import { Uploader } from './uploader';

export const metadata: Metadata = { title: 'Bulk upload' };

type Search = Promise<Record<string, string | undefined>>;

/** The template's category: a form that reloads the page with it in the URL. */
function ChooseCategory({
  choices,
  chosen,
}: {
  choices: readonly CategoryRow[];
  chosen: string | undefined;
}) {
  return (
    <form
      method="get"
      aria-label="Choose the template's category"
      className="flex flex-wrap items-end gap-3"
    >
      <label className={TOOLBAR_FIELD}>
        <span>Category</span>
        <select name="category" defaultValue={chosen ?? ''} className={HUB_CONTROL}>
          {choices.map((c) => (
            <option key={c.id} value={c.id}>
              {'· '.repeat(c.depth)}
              {c.name}
              {c.request?.status === 'approved' || c.coveredBy ? '' : ' (not approved)'}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" className={hubCta('outline')}>
        Show its columns
      </button>
    </form>
  );
}

/** The chosen category's template: its download, and what each column takes. */
function Template({ template, open }: { template: TemplateView; open: readonly LocationView[] }) {
  return (
    <>
      <div>
        <a className={hubCta('brand')} href={`/listings/template?category=${template.category.id}`}>
          <DownloadIcon /> Download the {template.category.name} template
        </a>
      </div>
      <Facts
        items={templateColumns(template).map((column) => {
          const attribute = template.attributes.find((a) => a.key === column);
          return {
            key: column,
            label: <code className={CODE}>{column}</code>,
            value: attribute ? attributeGuide(attribute) : COLUMN_GUIDE[column],
          };
        })}
      />
      {open.length > 0 ? (
        <Muted>Your pickup address codes: {open.map((p) => p.code).join(', ')}.</Muted>
      ) : null}
    </>
  );
}

export default async function UploadPage({ searchParams }: { searchParams: Search }) {
  const params = await searchParams;
  const seller = await requireSeller('/listings/upload');
  const [asked, tree, places] = await Promise.all([
    categories(seller),
    catalogueTree(),
    locations(seller),
  ]);
  const rows = categoryRows(tree, asked);
  const choices = templateChoices(rows);
  const approved = choices.filter((c) => c.request?.status === 'approved' || c.coveredBy);
  const chosen =
    params.category && CATEGORY_ID.test(params.category) ? params.category : approved[0]?.id;
  const template = chosen
    ? (
        await coreApi(seller.token).GET('/v1/orgs/{orgId}/listings/template', {
          params: { path: { orgId: seller.org.id }, query: { categoryId: chosen } },
        })
      ).data
    : undefined;
  const open = places.filter((p) => p.status === 'active');

  return (
    <Page>
      <HubHead
        title="Bulk upload"
        lede={
          <>
            List your range from a spreadsheet: one row per product and pickup address. We find each
            product in our catalogue by SKU, then barcode, then brand and model, and show you what
            would happen before anything changes. A product we lack can be proposed from its row;
            follow it on{' '}
            <Link href="/listings/proposals" className={TEXT_LINK}>
              Product proposals
            </Link>
            .
          </>
        }
      />

      {approved.length === 0 ? (
        <Alert tone="warning" role="note">
          You are not approved in any category yet, so no row would be listed.{' '}
          <Link href="/categories" className={TEXT_LINK}>
            Ask for the categories you stock.
          </Link>
        </Alert>
      ) : null}
      {open.length === 0 ? (
        <Alert tone="warning" role="note">
          Every row names a pickup address code, and you have none open.{' '}
          <Link href="/locations" className={TEXT_LINK}>
            Add one first.
          </Link>
        </Alert>
      ) : null}

      <Panel id="template" title="1. The template">
        <ChooseCategory choices={choices} chosen={chosen} />
        {template ? (
          <Template template={template} open={open} />
        ) : (
          <Muted>Choose a category to see its columns.</Muted>
        )}
      </Panel>

      <Panel id="file" title="2. Your file">
        <Uploader
          orgId={seller.org.id}
          canApply={seller.isOwner}
          categories={rows.map(({ id, name, depth }) => ({ id, name, depth }))}
        />
      </Panel>
    </Page>
  );
}
