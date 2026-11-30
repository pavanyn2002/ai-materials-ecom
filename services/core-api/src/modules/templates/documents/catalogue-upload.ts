// Catalogue upload templates (docs/design/templates.md §2, §3): a spreadsheet layout for one
// category's products, one row per variant, built from the category's full attribute list and
// its rules, ready to map onto Catalogue's import (R1-05). The columns follow the category, so a
// new required attribute shows up in the next download without editing the template.
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import type { TemplatePorts, UploadSchema } from './ports';

export const CatalogueUploadContent = z.object({
  categoryId: z.string().regex(/^cat_[0-9A-HJKMNP-TV-Z]{26}$/),
  /** Extra guidance for sellers, by column key. */
  help: z.record(z.string(), z.string().trim().min(2).max(300)).default({}),
});
export type CatalogueUploadContent = z.infer<typeof CatalogueUploadContent>;

export const CatalogueUploadVariables = z.object({}).loose();

interface Column {
  key: string;
  label: string;
  required: boolean;
  type: 'text' | 'number' | 'boolean' | 'enum' | 'multi_enum' | 'date' | 'paise';
  unit: string | null;
  options: string[] | null;
  help: string | null;
}

/** On save: the category exists and takes products (a leaf). */
export async function checkCatalogueUpload(
  content: CatalogueUploadContent,
  ports: TemplatePorts,
): Promise<void> {
  const schema = await ports.uploadSchema(content.categoryId);
  if (!schema.leaf) {
    throw new AppError('CATEGORY_NOT_LEAF', 422, 'Products live in leaf categories only.');
  }
}

const field = (
  key: string,
  label: string,
  required: boolean,
  type: Column['type'] = 'text',
): Omit<Column, 'help'> => ({ key, label, required, type, unit: null, options: null });

function exampleValue(column: Column): string {
  if (column.options?.length) return column.options[0] as string;
  switch (column.type) {
    case 'number':
      return '1';
    case 'boolean':
      return 'true';
    case 'paise':
      return '125000';
    case 'date':
      return '2027-03-31';
    default:
      return column.key === 'slug'
        ? 'example-product'
        : column.key === 'sku'
          ? 'SKU-0001'
          : 'Example';
  }
}

/** RFC 4180 quoting, and a leading `'` on text a spreadsheet would run as a formula. */
const csvCell = (raw: string) => {
  const value = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
};

export function renderCatalogueUpload(content: CatalogueUploadContent, schema: UploadSchema) {
  const { effective } = schema;
  const attribute = (prefix: string) => (a: UploadSchema['effective']['attributes'][number]) => ({
    key: `${prefix}${a.key}`,
    label: a.label,
    required: a.required,
    type: a.type,
    unit: a.unit ?? null,
    options: a.options ?? null,
  });
  const lm = effective.legalMetrology;
  const base: Omit<Column, 'help'>[] = [
    field('slug', 'Product slug', true),
    field('title', 'Product title', true),
    field('brand', 'Brand', true),
    field('description', 'Description', false),
    field('hsn', 'HSN code', true),
    // Legal Metrology declarations for packaged goods (catalogue.md).
    field('generic_name', 'Generic name', lm),
    field('manufacturer_name', 'Manufacturer', lm),
    field('manufacturer_address', 'Manufacturer address', lm),
    field('country_of_origin', 'Country of origin (ISO code)', lm),
    field('importer_name', 'Importer', false),
    field('importer_address', 'Importer address', false),
    field('consumer_care', 'Consumer care contact', lm),
    ...(effective.bis
      ? [
          field('bis_number', `BIS ${effective.bis.scheme} number`, true),
          field('bis_valid_until', 'BIS valid until', true, 'date'),
        ]
      : []),
    ...effective.attributes.filter((a) => a.level === 'product').map(attribute('attr.')),
    field('sku', 'Variant SKU', true),
    field('gtin', 'GTIN (barcode)', false),
    field('mrp_paise', 'MRP in paise, incl. taxes', lm, 'paise'),
    field('net_quantity', 'Net quantity', lm, 'number'),
    field('net_quantity_unit', 'Net quantity unit', lm),
    ...effective.attributes.filter((a) => a.level === 'variant').map(attribute('var.')),
  ];
  const columns: Column[] = base.map((c) => ({ ...c, help: content.help[c.key] ?? null }));
  return {
    category: schema.category,
    rowPer: 'variant',
    columns,
    csvHeader: columns.map((c) => csvCell(c.key)).join(','),
    csvExample: columns.map((c) => csvCell(exampleValue(c))).join(','),
  };
}

export const loadCatalogueUpload = (content: CatalogueUploadContent, ports: TemplatePorts) =>
  ports.uploadSchema(content.categoryId);
