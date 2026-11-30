// The upload template per category (docs/design/seller-hub.md §4.1): the columns that find the
// product, one column per variant attribute of the category, then the offer's. Written from the
// category's schema, so it follows it. Pure: unit-tested.
import { KEY_COLUMNS, OFFER_COLUMNS, reportCell } from './bulk-upload';
import type { TemplateView } from './types';

export const templateColumns = (template: Pick<TemplateView, 'attributes'>): string[] => [
  ...KEY_COLUMNS,
  ...template.attributes.map((a) => a.key),
  ...OFFER_COLUMNS,
];

/** The template's file name: `tiles-template.csv`. */
export const templateFileName = (template: Pick<TemplateView, 'category'>): string =>
  `${template.category.slug.replace(/[^a-z0-9-]/g, '') || 'category'}-template.csv`;

/** The template as CSV: the header row only, so nothing in it is ever uploaded by mistake. */
export const templateCsv = (template: Pick<TemplateView, 'attributes'>): string =>
  `${templateColumns(template).map(reportCell).join(',')}\r\n`;

/** What each fixed column means, for the page's guide. */
export const COLUMN_GUIDE: Record<string, string> = {
  seller_sku: 'Your own code: echoed back in the report, never matched.',
  sku: 'Our SKU, when you know it. It wins over everything else.',
  gtin: 'The barcode: 8, 12, 13 or 14 digits.',
  brand: 'The brand as on the box.',
  model: 'The model or product name as on the box.',
  location_code: 'The code of the pickup address it ships from.',
  price: 'Rupees a unit, without GST, at most two decimals.',
  mrp: 'The MRP printed on your stock, in rupees. Optional.',
  stock: 'Units on hand. Leave empty if you do not track stock.',
  lead_days: 'Days from order to dispatch; 1 when empty.',
  min_quantity: 'The least a buyer may order; 1 when empty.',
  max_quantity: 'The most a buyer may order. Optional.',
  unit: 'What one unit is: NOS, PCS, BOX, BAG and so on.',
  low_stock_at: 'Tell me when stock falls to this. Optional.',
  status: 'active or withdrawn; active when empty.',
};

/** A variant attribute column's meaning: its label, unit and choices. */
export function attributeGuide(attribute: TemplateView['attributes'][number]): string {
  const unit = attribute.unit ? ` in ${attribute.unit}` : '';
  const choices = attribute.options?.length ? `: one of ${attribute.options.join(', ')}` : '';
  return `${attribute.label}${unit}${choices}. Chooses among a product’s variants when matched by brand and model.`;
}
