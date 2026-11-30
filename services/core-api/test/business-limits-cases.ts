// The business limits R3-31 moved out of the database (adaptability.md §7, D-ADAPT-13): for each
// widened CHECK bound, the setting that now holds the company's range, its shipped value (the
// constant it replaced, C10), the old CHECK bound and the new safety ceiling (the registry's
// `max`, or `min` for a floor). `probe` builds a row of SQL expressions that puts `n` in the
// bounded place, with the other columns the constraint reads where a null would hide the bound.

export interface LimitCase {
  /** The registry key. */
  key: string;
  /** Today's value: the setting's default. */
  shipped: number;
  /** The bound the CHECK had before migration 0132. */
  old: number;
  /** The bound it has now: the registry's `max` (`min` for a floor). */
  ceiling: number;
  /** A floor (the least value) rather than a ceiling. */
  floor?: boolean;
  table: string;
  constraint: string;
  /** Column → SQL expression for a row whose bounded value is `n`. */
  probe: (n: number) => Record<string, string>;
}

/** A text[] of n ids. */
const ids = (n: number) => `array(select 'med_' || g from generate_series(1, ${n}) g)`;
/** A jsonb array of n empty objects. */
const items = (n: number) =>
  `coalesce((select jsonb_agg('{}'::jsonb) from generate_series(1, ${n})), '[]'::jsonb)`;

const quantity = (table: string, constraint: string): LimitCase => ({
  key: 'commerce.line.max_quantity',
  shipped: 100_000,
  old: 100_000,
  ceiling: 10_000_000,
  table,
  constraint,
  probe: (n) => ({ quantity: String(n) }),
});

export const LIMIT_CASES: readonly LimitCase[] = [
  quantity('commerce_cart_lines', 'commerce_cart_lines_quantity_ck'),
  quantity('materials_list_items', 'materials_list_items_quantity_ck'),
  quantity('commerce_rfq_lines', 'commerce_rfq_lines_ck'),
  quantity('moodboard_items', 'moodboard_items_ck'),
  {
    key: 'commerce.orders.max_lines',
    shipped: 100,
    old: 100,
    ceiling: 500,
    table: 'materials_orders',
    constraint: 'materials_orders_ck',
    probe: (n) => ({ lines: items(n) }),
  },
  {
    key: 'commerce.shared_carts.max_lines',
    shipped: 100,
    old: 100,
    ceiling: 500,
    table: 'commerce_shared_carts',
    constraint: 'commerce_shared_carts_ck',
    probe: (n) => ({ lines: items(n) }),
  },
  {
    key: 'commerce.boq.max_rows',
    shipped: 200,
    old: 200,
    ceiling: 1_000,
    table: 'commerce_boq_imports',
    constraint: 'commerce_boq_imports_ck',
    probe: (n) => ({ rows: items(n) }),
  },
  {
    key: 'commerce.reorders.max_lines',
    shipped: 50,
    old: 50,
    ceiling: 200,
    table: 'commerce_reorders',
    constraint: 'commerce_reorders_ck',
    probe: (n) => ({ lines: items(n), cadence: `'weeks'`, every_weeks: '1' }),
  },
  {
    key: 'commerce.reorders.max_every_weeks',
    shipped: 12,
    old: 12,
    ceiling: 52,
    table: 'commerce_reorders',
    constraint: 'commerce_reorders_ck',
    probe: (n) => ({ lines: items(1), cadence: `'weeks'`, every_weeks: String(n) }),
  },
  {
    key: 'commerce.offers.max_lead_days',
    shipped: 60,
    old: 60,
    ceiling: 365,
    table: 'commerce_price_items',
    constraint: 'commerce_price_items_offer_ck',
    probe: (n) => ({ lead_days: String(n) }),
  },
  {
    key: 'commerce.samples.max_price_paise',
    shipped: 500_000,
    old: 500_000,
    ceiling: 5_000_000,
    table: 'commerce_sample_offers',
    constraint: 'commerce_sample_offers_ck',
    probe: (n) => ({ price_paise: String(n) }),
  },
  // Not `pricing.promotions.max_emi_tenures`: it stops at the six plan lengths there are, under
  // 0132's headroom of 12 (business-limits.test.ts).
  {
    key: 'ads.bids.min_paise',
    shipped: 200,
    old: 200,
    ceiling: 1,
    floor: true,
    table: 'ads_bids',
    constraint: 'ads_bids_ck',
    probe: (n) => ({ bid_paise: String(n) }),
  },
  {
    // The auction never prices a click below the least bid, so its floor moves with it.
    key: 'ads.bids.min_paise',
    shipped: 200,
    old: 200,
    ceiling: 1,
    floor: true,
    table: 'ads_clicks',
    constraint: 'ads_clicks_ck',
    probe: (n) => ({ auction_paise: String(n) }),
  },
  {
    key: 'ads.campaigns.min_daily_budget_paise',
    shipped: 200,
    old: 200,
    ceiling: 100,
    floor: true,
    table: 'ads_campaigns',
    constraint: 'ads_campaigns_ck',
    probe: (n) => ({ daily_budget_paise: String(n) }),
  },
  {
    key: 'ads.campaigns.max_daily_budget_paise',
    shipped: 10_000_000,
    old: 10_000_000,
    ceiling: 100_000_000,
    table: 'ads_campaigns',
    constraint: 'ads_campaigns_ck',
    probe: (n) => ({ daily_budget_paise: String(n) }),
  },
  {
    key: 'ads.campaigns.max_offers',
    shipped: 20,
    old: 20,
    ceiling: 100,
    table: 'ads_campaigns',
    constraint: 'ads_campaigns_ck',
    probe: (n) => ({ offer_ids: ids(n), product_ids: ids(n) }),
  },
  ...(['catalogue_products', 'catalogue_services'] as const).map((table): LimitCase => ({
    key: 'catalogue.warranty.max_months',
    shipped: 120,
    old: 120,
    ceiling: 600,
    table,
    constraint: `${table}_warranty_ck`,
    // Months and terms come together.
    probe: (n) => ({ warranty_months: String(n), warranty_terms: `'Parts and labour'` }),
  })),
  {
    // A warranty registered from a product or service keeps its months.
    key: 'catalogue.warranty.max_months',
    shipped: 120,
    old: 120,
    ceiling: 600,
    table: 'aftersales_warranties',
    constraint: 'aftersales_warranties_ck',
    probe: (n) => ({ months: String(n) }),
  },
  {
    key: 'aftersales.warranties.max_documents',
    // The shipped value was already below the CHECK's 10.
    shipped: 5,
    old: 10,
    ceiling: 30,
    table: 'aftersales_warranties',
    constraint: 'aftersales_warranties_ck',
    probe: (n) => ({ document_ids: ids(n) }),
  },
  {
    key: 'aftersales.requests.max_photos',
    shipped: 6,
    old: 6,
    ceiling: 20,
    table: 'aftersales_service_requests',
    constraint: 'aftersales_service_requests_ck',
    probe: (n) => ({ photo_ids: ids(n) }),
  },
  {
    key: 'aftersales.requests.max_proof_photos',
    shipped: 20,
    old: 20,
    ceiling: 50,
    table: 'aftersales_service_requests',
    constraint: 'aftersales_service_requests_ck',
    probe: (n) => ({ proof_photo_ids: ids(n) }),
  },
  {
    key: 'financing.tenure.min_months',
    shipped: 3,
    old: 3,
    ceiling: 1,
    floor: true,
    table: 'financing_applications',
    constraint: 'financing_applications_ck',
    probe: (n) => ({ tenure_months: String(n) }),
  },
  {
    key: 'financing.tenure.max_months',
    shipped: 60,
    old: 60,
    ceiling: 360,
    table: 'financing_applications',
    constraint: 'financing_applications_ck',
    probe: (n) => ({ tenure_months: String(n) }),
  },
  {
    key: 'toolkit.invoices.max_payment_terms_days',
    shipped: 90,
    old: 90,
    ceiling: 365,
    table: 'toolkit_settings',
    constraint: 'toolkit_settings_ck',
    probe: (n) => ({ payment_terms_days: String(n) }),
  },
  {
    key: 'toolkit.quotes.max_validity_days',
    shipped: 90,
    old: 90,
    ceiling: 365,
    table: 'toolkit_settings',
    constraint: 'toolkit_settings_ck',
    probe: (n) => ({ quote_validity_days: String(n) }),
  },
  ...(['toolkit_invoices', 'toolkit_quotes'] as const).map((table): LimitCase => ({
    key: 'toolkit.documents.max_lines',
    shipped: 100,
    old: 100,
    ceiling: 500,
    table,
    constraint: `${table}_ck`,
    probe: (n) => ({ lines: items(n) }),
  })),
  {
    key: 'pos.bills.max_lines',
    shipped: 100,
    old: 100,
    ceiling: 500,
    table: 'pos_bills',
    constraint: 'pos_bills_ck',
    probe: (n) => ({ lines: items(n) }),
  },
  {
    // A project's plan only: migration 0075 dropped `project_quotes.plan` and its CHECK.
    key: 'projects.plans.max_milestones',
    shipped: 12,
    old: 20,
    ceiling: 50,
    table: 'projects',
    constraint: 'projects_plan_ck',
    probe: (n) => ({ plan: `jsonb_build_object('milestones', ${items(n)})` }),
  },
  {
    key: 'projects.inspections.max_rooms',
    shipped: 20,
    old: 20,
    ceiling: 100,
    table: 'project_inspections',
    constraint: 'project_inspections_survey_ck',
    probe: (n) => ({ survey: `jsonb_build_object('unit', 'm', 'rooms', ${items(n)})` }),
  },
  {
    key: 'projects.updates.max_photos',
    shipped: 10,
    old: 10,
    ceiling: 50,
    table: 'project_updates',
    constraint: 'project_updates_size_ck',
    probe: (n) => ({ photo_ids: ids(n) }),
  },
  {
    key: 'projects.updates.max_issues',
    shipped: 5,
    old: 5,
    ceiling: 20,
    table: 'project_updates',
    constraint: 'project_updates_size_ck',
    probe: (n) => ({ issues: items(n) }),
  },
  {
    key: 'projects.updates.max_materials',
    shipped: 30,
    old: 30,
    ceiling: 100,
    table: 'project_updates',
    constraint: 'project_updates_size_ck',
    probe: (n) => ({ materials: items(n) }),
  },
  {
    key: 'projects.snags.max_photos',
    // The shipped value was already below the CHECK's 20.
    shipped: 6,
    old: 20,
    ceiling: 50,
    table: 'project_snags',
    constraint: 'project_snags_photos_ck',
    probe: (n) => ({ photo_ids: ids(n), fix_photo_ids: ids(n) }),
  },
  {
    key: 'reviews.limits.max_photos',
    shipped: 6,
    old: 6,
    ceiling: 20,
    table: 'customer_reviews',
    constraint: 'customer_reviews_ck',
    probe: (n) => ({ photo_ids: ids(n) }),
  },
  {
    key: 'catalogue.proposals.max_photos',
    shipped: 8,
    old: 8,
    ceiling: 20,
    table: 'catalogue_proposals',
    constraint: 'catalogue_proposals_photos_ck',
    probe: (n) => ({ photo_ids: ids(n) }),
  },
  {
    key: 'catalogue.pages.max_images',
    shipped: 6,
    old: 6,
    ceiling: 20,
    table: 'catalogue_service_pages',
    constraint: 'catalogue_service_pages_ck',
    probe: (n) => ({ image_ids: ids(n) }),
  },
  {
    key: 'catalogue.pages.max_highlights',
    shipped: 8,
    old: 8,
    ceiling: 20,
    table: 'catalogue_service_pages',
    constraint: 'catalogue_service_pages_ck',
    probe: (n) => ({ highlights: items(n) }),
  },
  {
    key: 'catalogue.pages.max_steps',
    shipped: 8,
    old: 8,
    ceiling: 20,
    table: 'catalogue_service_pages',
    constraint: 'catalogue_service_pages_ck',
    probe: (n) => ({ steps: items(n) }),
  },
  {
    key: 'catalogue.pages.max_faqs',
    shipped: 20,
    old: 20,
    ceiling: 50,
    table: 'catalogue_service_pages',
    constraint: 'catalogue_service_pages_ck',
    probe: (n) => ({ faqs: items(n) }),
  },
  {
    key: 'cities.registry.max_pincode_prefixes',
    shipped: 50,
    old: 50,
    ceiling: 200,
    table: 'city_registry',
    constraint: 'city_registry_ck',
    probe: (n) => ({
      pincode_prefixes: `array(select (560 + g % 400)::text from generate_series(1, ${n}) g)`,
    }),
  },
];

/** A value just past the old bound, within the ceiling. */
export const pastOld = (c: LimitCase) => (c.floor ? c.old - 1 : c.old + 1);
/** A value just past the ceiling. */
export const pastCeiling = (c: LimitCase) => (c.floor ? c.ceiling - 1 : c.ceiling + 1);
