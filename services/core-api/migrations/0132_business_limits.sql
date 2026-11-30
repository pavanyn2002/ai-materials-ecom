-- Business limits out of DB CHECKs (adaptability.md §7, D-ADAPT-13; R3-31): each CHECK below
-- bounded a business choice (lines, quantities, photos, months, days, prices). It is widened to a
-- safety ceiling, at least five times the old bound, and the company's range moves to the settings
-- register: the setting's registry min/max is the range, its shipped default the old bound (C10).
-- Integrity and safety CHECKs (sums, state consistency, percentages, rating scales, tenders, POS
-- numbering, consignments, carrier items, cost quotas) are kept. Every new CHECK only widens the old
-- one, so every row already there passes it. The brand-authorisation state-code CHECK is R3-14's.
-- A no-cost EMI promotion's plan lengths go to 12 as headroom only: its setting
-- (`pricing.promotions.max_emi_tenures`) stops at the six plan lengths there are.
-- Hand-written CHECKs (not in the drizzle schema, so not in the snapshot) come first.
ALTER TABLE materials_orders DROP CONSTRAINT materials_orders_ck;--> statement-breakpoint
ALTER TABLE materials_orders ADD CONSTRAINT materials_orders_ck CHECK (
  status IN ('pending_payment', 'paid', 'confirmed', 'dispatched', 'delivered', 'claimed',
    'released', 'refunding', 'refunded', 'cancelled', 'returning')
  AND (cancelled_by IS NULL OR cancelled_by IN ('customer', 'seller', 'staff', 'system'))
  AND site_state_code ~ '^[0-9]{2}$'
  AND pincode ~ '^[1-9][0-9]{5}$'
  AND jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 500
  AND (eway_bill_number IS NULL OR eway_bill_number ~ '^[0-9]{12}$')
  AND (status NOT IN ('confirmed', 'dispatched', 'delivered', 'claimed', 'released', 'returning')
    OR (promised_date IS NOT NULL AND confirmed_at IS NOT NULL))
  AND (status NOT IN ('dispatched', 'delivered', 'claimed', 'released', 'returning')
    OR (invoice_id IS NOT NULL AND invoice_number IS NOT NULL AND dispatched_at IS NOT NULL
      AND (amount_paise <= 5000000 OR eway_bill_number IS NOT NULL)))
  AND (status NOT IN ('delivered', 'claimed', 'released', 'returning')
    OR ((cardinality(proof_photo_ids) > 0
        OR (proof_otp_verified AND delivery_mode = 'platform')
        OR (proof_otp_verified AND delivery_mode IS NOT DISTINCT FROM 'pickup'
          AND picked_up_at IS NOT NULL))
      AND delivered_at IS NOT NULL AND release_at IS NOT NULL AND received_by IS NOT NULL))
  AND (status <> 'paid' OR kind = 'project' OR accept_by IS NOT NULL)
);--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_plan_ck";--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_plan_ck" CHECK ("plan" is null or coalesce(jsonb_typeof("plan") = 'object' and jsonb_typeof("plan"->'milestones') = 'array' and jsonb_array_length("plan"->'milestones') between 1 and 50, false));--> statement-breakpoint
-- A quote has no plan of its own: 0075 dropped `project_quotes.plan` with its CHECK, so the
-- project's plan CHECK above is the only plan bound.
ALTER TABLE "project_inspections" DROP CONSTRAINT "project_inspections_survey_ck";--> statement-breakpoint
ALTER TABLE "project_inspections" ADD CONSTRAINT "project_inspections_survey_ck" CHECK ("survey" is null or (jsonb_typeof("survey") = 'object' and case when jsonb_typeof("survey"->'rooms') = 'array' then jsonb_array_length("survey"->'rooms') between 1 and 100 and "survey"->>'unit' in ('ft', 'm') else false end));--> statement-breakpoint
ALTER TABLE project_updates DROP CONSTRAINT project_updates_size_ck;--> statement-breakpoint
ALTER TABLE project_updates ADD CONSTRAINT project_updates_size_ck CHECK (
  cardinality(photo_ids) <= 50
  AND jsonb_array_length(issues) <= 20
  AND jsonb_array_length(materials) <= 100
  AND char_length(notes) <= 4000
);--> statement-breakpoint
-- The drizzle schema's CHECKs, as the snapshot holds them.
ALTER TABLE "commerce_cart_lines" DROP CONSTRAINT "commerce_cart_lines_quantity_ck";--> statement-breakpoint
ALTER TABLE "commerce_cart_lines" ADD CONSTRAINT "commerce_cart_lines_quantity_ck" CHECK ("commerce_cart_lines"."quantity" between 1 and 10000000);--> statement-breakpoint
ALTER TABLE "materials_list_items" DROP CONSTRAINT "materials_list_items_quantity_ck";--> statement-breakpoint
ALTER TABLE "materials_list_items" ADD CONSTRAINT "materials_list_items_quantity_ck" CHECK ("materials_list_items"."quantity" between 1 and 10000000);--> statement-breakpoint
ALTER TABLE "commerce_rfq_lines" DROP CONSTRAINT "commerce_rfq_lines_ck";--> statement-breakpoint
ALTER TABLE "commerce_rfq_lines" ADD CONSTRAINT "commerce_rfq_lines_ck" CHECK ("commerce_rfq_lines"."quantity" between 1 and 10000000 and "commerce_rfq_lines"."line_no" >= 1);--> statement-breakpoint
ALTER TABLE "moodboard_items" DROP CONSTRAINT "moodboard_items_ck";--> statement-breakpoint
ALTER TABLE "moodboard_items" ADD CONSTRAINT "moodboard_items_ck" CHECK (("moodboard_items"."quantity" is null or "moodboard_items"."quantity" between 1 and 10000000)
        and ("moodboard_items"."spec" is null or char_length("moodboard_items"."spec") between 1 and 300));--> statement-breakpoint
ALTER TABLE "commerce_shared_carts" DROP CONSTRAINT "commerce_shared_carts_ck";--> statement-breakpoint
ALTER TABLE "commerce_shared_carts" ADD CONSTRAINT "commerce_shared_carts_ck" CHECK (jsonb_array_length("commerce_shared_carts"."lines") between 1 and 500 and ("commerce_shared_carts"."note" is null or char_length("commerce_shared_carts"."note") <= 300) and "commerce_shared_carts"."opened_count" >= 0 and "commerce_shared_carts"."taken_count" >= 0);--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" DROP CONSTRAINT "commerce_boq_imports_ck";--> statement-breakpoint
ALTER TABLE "commerce_boq_imports" ADD CONSTRAINT "commerce_boq_imports_ck" CHECK ("commerce_boq_imports"."status" in ('review', 'carted', 'discarded') and "commerce_boq_imports"."source" in ('upload', 'template', 'board') and ("commerce_boq_imports"."source" = 'upload') = ("commerce_boq_imports"."source_ref" is null) and char_length("commerce_boq_imports"."name") between 1 and 80 and jsonb_typeof("commerce_boq_imports"."rows") = 'array' and jsonb_array_length("commerce_boq_imports"."rows") between 1 and 1000 and ("commerce_boq_imports"."status" <> 'carted' or "commerce_boq_imports"."carted_at" is not null));--> statement-breakpoint
ALTER TABLE "commerce_reorders" DROP CONSTRAINT "commerce_reorders_ck";--> statement-breakpoint
ALTER TABLE "commerce_reorders" ADD CONSTRAINT "commerce_reorders_ck" CHECK ("commerce_reorders"."status" in ('active', 'paused', 'ended') and char_length("commerce_reorders"."name") between 1 and 60 and jsonb_typeof("commerce_reorders"."lines") = 'array' and jsonb_array_length("commerce_reorders"."lines") between 1 and 200 and (("commerce_reorders"."cadence" = 'weeks' and "commerce_reorders"."every_weeks" between 1 and 52 and "commerce_reorders"."day_of_month" is null) or ("commerce_reorders"."cadence" = 'monthly' and "commerce_reorders"."day_of_month" between 1 and 28 and "commerce_reorders"."every_weeks" is null)) and ("commerce_reorders"."pincode" is null or "commerce_reorders"."pincode" ~ '^[1-9][0-9]{5}$'));--> statement-breakpoint
ALTER TABLE "commerce_price_items" DROP CONSTRAINT "commerce_price_items_offer_ck";--> statement-breakpoint
ALTER TABLE "commerce_price_items" ADD CONSTRAINT "commerce_price_items_offer_ck" CHECK ("commerce_price_items"."stock_reserved" >= 0 and "commerce_price_items"."stock_reserved" <= "commerce_price_items"."stock_on_hand" and "commerce_price_items"."lead_days" between 0 and 365 and ("commerce_price_items"."max_quantity" is null or "commerce_price_items"."max_quantity" >= "commerce_price_items"."min_quantity") and ("commerce_price_items"."mrp_paise" is null or "commerce_price_items"."mrp_paise" > 0) and ("commerce_price_items"."low_stock_threshold" is null or "commerce_price_items"."low_stock_threshold" >= 0) and ("commerce_price_items"."stock_tracked" or ("commerce_price_items"."stock_on_hand" = 0 and "commerce_price_items"."stock_reserved" = 0 and "commerce_price_items"."low_stock_threshold" is null)));--> statement-breakpoint
ALTER TABLE "commerce_sample_offers" DROP CONSTRAINT "commerce_sample_offers_ck";--> statement-breakpoint
ALTER TABLE "commerce_sample_offers" ADD CONSTRAINT "commerce_sample_offers_ck" CHECK ("commerce_sample_offers"."price_paise" > 0 and "commerce_sample_offers"."price_paise" <= 5000000 and "commerce_sample_offers"."stock" >= 0 and "commerce_sample_offers"."status" in ('active', 'paused'));--> statement-breakpoint
ALTER TABLE "pricing_promotions" DROP CONSTRAINT "pricing_promotions_ck";--> statement-breakpoint
ALTER TABLE "pricing_promotions" ADD CONSTRAINT "pricing_promotions_ck" CHECK (("pricing_promotions"."kind" = 'coupon') = ("pricing_promotions"."code" is not null)
        and ("pricing_promotions"."benefit_kind" = 'percent' and "pricing_promotions"."benefit_bps" between 1 and 9000 and "pricing_promotions"."benefit_paise" is null
          or "pricing_promotions"."benefit_kind" = 'amount' and "pricing_promotions"."benefit_paise" > 0 and "pricing_promotions"."benefit_bps" is null and "pricing_promotions"."cap_paise" is null
          or "pricing_promotions"."benefit_kind" = 'subvention' and "pricing_promotions"."benefit_bps" is null and "pricing_promotions"."benefit_paise" is null and "pricing_promotions"."cap_paise" is null)
        and ("pricing_promotions"."kind" = 'no_cost_emi') = ("pricing_promotions"."benefit_kind" = 'subvention')
        and ("pricing_promotions"."kind" = 'no_cost_emi') = ("pricing_promotions"."emi_tenures" is not null and cardinality("pricing_promotions"."emi_tenures") between 1 and 12)
        and ("pricing_promotions"."cap_paise" is null or "pricing_promotions"."cap_paise" > 0)
        and "pricing_promotions"."min_goods_paise" >= 0 and "pricing_promotions"."ends_at" > "pricing_promotions"."starts_at"
        and "pricing_promotions"."budget_paise" > 0 and "pricing_promotions"."reserved_paise" >= 0 and "pricing_promotions"."spent_paise" >= 0
        and "pricing_promotions"."reserved_paise" + "pricing_promotions"."spent_paise" <= "pricing_promotions"."budget_paise"
        and "pricing_promotions"."per_customer" >= 1 and ("pricing_promotions"."total_uses" is null or "pricing_promotions"."total_uses" >= 1));--> statement-breakpoint
ALTER TABLE "ads_campaigns" DROP CONSTRAINT "ads_campaigns_ck";--> statement-breakpoint
ALTER TABLE "ads_campaigns" ADD CONSTRAINT "ads_campaigns_ck" CHECK ("ads_campaigns"."status" in ('draft', 'review', 'active', 'paused', 'suspended', 'ended')
        and char_length("ads_campaigns"."name") between 3 and 80
        and "ads_campaigns"."daily_budget_paise" between 100 and 100000000
        and cardinality("ads_campaigns"."offer_ids") between 1 and 100
        and cardinality("ads_campaigns"."product_ids") between 1 and 100
        and ("ads_campaigns"."ends_on" is null or "ads_campaigns"."ends_on" >= "ads_campaigns"."starts_on"));--> statement-breakpoint
ALTER TABLE "ads_bids" DROP CONSTRAINT "ads_bids_ck";--> statement-breakpoint
ALTER TABLE "ads_bids" ADD CONSTRAINT "ads_bids_ck" CHECK ("ads_bids"."kind" in ('keyword', 'category') and "ads_bids"."bid_paise" between 1 and 100000);--> statement-breakpoint
ALTER TABLE "ads_clicks" DROP CONSTRAINT "ads_clicks_ck";--> statement-breakpoint
ALTER TABLE "ads_clicks" ADD CONSTRAINT "ads_clicks_ck" CHECK ("ads_clicks"."outcome" in ('counted', 'duplicate', 'bot', 'budget', 'inactive', 'stale', 'limit', 'network_limit', 'void')
        and "ads_clicks"."placement" in ('search', 'category', 'collection')
        and ("ads_clicks"."outcome" in ('counted', 'void')) = ("ads_clicks"."price_paise" > 0)
        and "ads_clicks"."price_paise" >= 0 and "ads_clicks"."auction_paise" > 0);--> statement-breakpoint
ALTER TABLE "catalogue_products" DROP CONSTRAINT "catalogue_products_warranty_ck";--> statement-breakpoint
ALTER TABLE "catalogue_products" ADD CONSTRAINT "catalogue_products_warranty_ck" CHECK (("catalogue_products"."warranty_months" is null) = ("catalogue_products"."warranty_terms" is null) and ("catalogue_products"."warranty_months" is null or "catalogue_products"."warranty_months" between 1 and 600) and ("catalogue_products"."warranty_terms" is null or char_length("catalogue_products"."warranty_terms") between 1 and 2000));--> statement-breakpoint
ALTER TABLE "catalogue_services" DROP CONSTRAINT "catalogue_services_warranty_ck";--> statement-breakpoint
ALTER TABLE "catalogue_services" ADD CONSTRAINT "catalogue_services_warranty_ck" CHECK (("catalogue_services"."warranty_months" is null) = ("catalogue_services"."warranty_terms" is null) and ("catalogue_services"."warranty_months" is null or "catalogue_services"."warranty_months" between 1 and 600) and ("catalogue_services"."warranty_terms" is null or char_length("catalogue_services"."warranty_terms") between 1 and 2000));--> statement-breakpoint
ALTER TABLE "aftersales_warranties" DROP CONSTRAINT "aftersales_warranties_ck";--> statement-breakpoint
ALTER TABLE "aftersales_warranties" ADD CONSTRAINT "aftersales_warranties_ck" CHECK ("aftersales_warranties"."kind" in ('product', 'service')
        and "aftersales_warranties"."source_kind" in ('order_line', 'project', 'quick_job')
        and "aftersales_warranties"."status" in ('active', 'expired', 'void')
        and ("aftersales_warranties"."kind" = 'product') = ("aftersales_warranties"."source_kind" = 'order_line')
        and (("aftersales_warranties"."source_kind" = 'order_line') = ("aftersales_warranties"."line_no" is not null and "aftersales_warranties"."variant_id" is not null and "aftersales_warranties"."product_id" is not null))
        and (("aftersales_warranties"."kind" = 'service') = ("aftersales_warranties"."service_code" is not null))
        and "aftersales_warranties"."months" between 1 and 600
        and char_length("aftersales_warranties"."terms") between 1 and 2000
        and char_length("aftersales_warranties"."title") between 1 and 200
        and "aftersales_warranties"."ends_on" >= "aftersales_warranties"."starts_on"
        and cardinality("aftersales_warranties"."document_ids") <= 30
        and (("aftersales_warranties"."status" = 'void') = ("aftersales_warranties"."void_reason" is not null)));--> statement-breakpoint
ALTER TABLE "aftersales_service_requests" DROP CONSTRAINT "aftersales_service_requests_ck";--> statement-breakpoint
ALTER TABLE "aftersales_service_requests" ADD CONSTRAINT "aftersales_service_requests_ck" CHECK ("aftersales_service_requests"."route" in ('vendor', 'seller', 'paid')
        and "aftersales_service_requests"."status" in ('open', 'in_progress', 'declined', 'done', 'resolved', 'closed', 'withdrawn')
        and ("aftersales_service_requests"."route" = 'paid') = ("aftersales_service_requests"."party_org_id" is null)
        and ("aftersales_service_requests"."route" = 'paid') = ("aftersales_service_requests"."respond_by" is null)
        and ("aftersales_service_requests"."respond_by" is null) = ("aftersales_service_requests"."resolve_by" is null)
        and char_length("aftersales_service_requests"."description") between 1 and 2000
        and cardinality("aftersales_service_requests"."photo_ids") <= 20
        and cardinality("aftersales_service_requests"."proof_photo_ids") <= 50
        and ("aftersales_service_requests"."status" <> 'done' or ("aftersales_service_requests"."visited_at" is not null and cardinality("aftersales_service_requests"."proof_photo_ids") > 0))
        and ("aftersales_service_requests"."status" <> 'declined' or "aftersales_service_requests"."decline_reason" is not null)
        and ("aftersales_service_requests"."booking_id" is null or "aftersales_service_requests"."route" = 'vendor')
        and ("aftersales_service_requests"."return_id" is null or "aftersales_service_requests"."route" = 'seller')
        and ("aftersales_service_requests"."quick_job_id" is null or "aftersales_service_requests"."route" = 'paid')
        and ("aftersales_service_requests"."status" <> 'resolved' or "aftersales_service_requests"."resolved_at" is not null)
        and ("aftersales_service_requests"."status" <> 'closed' or "aftersales_service_requests"."resolution" is not null));--> statement-breakpoint
ALTER TABLE "financing_applications" DROP CONSTRAINT "financing_applications_ck";--> statement-breakpoint
ALTER TABLE "financing_applications" ADD CONSTRAINT "financing_applications_ck" CHECK ("financing_applications"."amount_paise" > 0 and "financing_applications"."tenure_months" between 1 and 360
        and ("financing_applications"."sanctioned_paise" is null) = ("financing_applications"."kfs" is null)
        and ("financing_applications"."sanctioned_paise" is null or "financing_applications"."sanctioned_paise" between 1 and "financing_applications"."amount_paise")
        and ("financing_applications"."status" not in ('approved', 'accepted') or "financing_applications"."kfs" is not null)
        and ("financing_applications"."status" <> 'accepted' or "financing_applications"."kfs_accepted_at" is not null));--> statement-breakpoint
ALTER TABLE "toolkit_settings" DROP CONSTRAINT "toolkit_settings_ck";--> statement-breakpoint
ALTER TABLE "toolkit_settings" ADD CONSTRAINT "toolkit_settings_ck" CHECK ("toolkit_settings"."invoice_prefix" ~ '^[A-Z][A-Z0-9]{0,2}$' and "toolkit_settings"."payment_terms_days" between 0 and 365 and "toolkit_settings"."quote_validity_days" between 1 and 365 and ("toolkit_settings"."business_name" is null or char_length("toolkit_settings"."business_name") between 1 and 120));--> statement-breakpoint
ALTER TABLE "toolkit_invoices" DROP CONSTRAINT "toolkit_invoices_ck";--> statement-breakpoint
ALTER TABLE "toolkit_invoices" ADD CONSTRAINT "toolkit_invoices_ck" CHECK ("toolkit_invoices"."status" in ('issuing', 'issued', 'cancelled') and jsonb_typeof("toolkit_invoices"."lines") = 'array' and jsonb_array_length("toolkit_invoices"."lines") between 1 and 500 and "toolkit_invoices"."taxable_paise" > 0 and "toolkit_invoices"."total_paise" = "toolkit_invoices"."taxable_paise" + "toolkit_invoices"."cgst_paise" + "toolkit_invoices"."sgst_paise" + "toolkit_invoices"."igst_paise" and ("toolkit_invoices"."status" = 'issuing') = ("toolkit_invoices"."number" is null) and ("toolkit_invoices"."status" = 'cancelled') = ("toolkit_invoices"."cancelled_at" is not null) and "toolkit_invoices"."place_of_supply" ~ '^\d{2}$');--> statement-breakpoint
ALTER TABLE "toolkit_quotes" DROP CONSTRAINT "toolkit_quotes_ck";--> statement-breakpoint
ALTER TABLE "toolkit_quotes" ADD CONSTRAINT "toolkit_quotes_ck" CHECK ("toolkit_quotes"."status" in ('draft', 'sent', 'accepted', 'declined') and jsonb_typeof("toolkit_quotes"."lines") = 'array' and jsonb_array_length("toolkit_quotes"."lines") between 1 and 500 and "toolkit_quotes"."taxable_paise" >= 0 and "toolkit_quotes"."gst_paise" >= 0 and "toolkit_quotes"."total_paise" = "toolkit_quotes"."taxable_paise" + "toolkit_quotes"."gst_paise" and char_length("toolkit_quotes"."title") between 1 and 120 and ("toolkit_quotes"."status" = 'draft') = ("toolkit_quotes"."sent_at" is null) and ("toolkit_quotes"."status" = 'accepted') = ("toolkit_quotes"."accepted_at" is not null) and ("toolkit_quotes"."status" = 'declined') = ("toolkit_quotes"."declined_at" is not null) and ("toolkit_quotes"."status" <> 'draft' or "toolkit_quotes"."share_token_hash" is null));--> statement-breakpoint
ALTER TABLE "pos_bills" DROP CONSTRAINT "pos_bills_ck";--> statement-breakpoint
ALTER TABLE "pos_bills" ADD CONSTRAINT "pos_bills_ck" CHECK (jsonb_typeof("pos_bills"."lines") = 'array' and jsonb_array_length("pos_bills"."lines") between 1 and 500 and jsonb_typeof("pos_bills"."tenders") = 'array' and jsonb_array_length("pos_bills"."tenders") between 1 and 4 and "pos_bills"."taxable_paise" > 0 and "pos_bills"."cgst_paise" >= 0 and "pos_bills"."sgst_paise" >= 0 and "pos_bills"."total_paise" = "pos_bills"."taxable_paise" + "pos_bills"."cgst_paise" + "pos_bills"."sgst_paise" and "pos_bills"."credit_paise" between 0 and "pos_bills"."total_paise" and "pos_bills"."credit_outstanding_paise" between 0 and "pos_bills"."credit_paise" and "pos_bills"."credit_status" in ('none', 'open', 'settled') and ("pos_bills"."credit_status" = 'none') = ("pos_bills"."credit_paise" = 0) and ("pos_bills"."credit_status" = 'open') = ("pos_bills"."credit_outstanding_paise" > 0) and "pos_bills"."return_status" in ('none', 'part', 'full') and ("pos_bills"."customer_gstin" is null) = ("pos_bills"."customer_legal_name" is null) and ("pos_bills"."credit_paise" = 0 or ("pos_bills"."customer_name" is not null and "pos_bills"."customer_phone" is not null)) and "pos_bills"."seq" between 1 and 999999);--> statement-breakpoint
ALTER TABLE "project_snags" DROP CONSTRAINT "project_snags_photos_ck";--> statement-breakpoint
ALTER TABLE "project_snags" ADD CONSTRAINT "project_snags_photos_ck" CHECK (cardinality("project_snags"."photo_ids") between 1 and 50 and cardinality("project_snags"."fix_photo_ids") <= 50);--> statement-breakpoint
ALTER TABLE "customer_reviews" DROP CONSTRAINT "customer_reviews_ck";--> statement-breakpoint
ALTER TABLE "customer_reviews" ADD CONSTRAINT "customer_reviews_ck" CHECK ("customer_reviews"."rating" between 1 and 5
        and "customer_reviews"."subject_kind" in ('quick_job', 'project', 'materials_order')
        and "customer_reviews"."status" in ('pending', 'published', 'rejected')
        and ("customer_reviews"."status" = 'rejected') = ("customer_reviews"."reject_reason" is not null)
        and ("customer_reviews"."status" = 'published') = ("customer_reviews"."published_at" is not null)
        and cardinality("customer_reviews"."photo_ids") <= 20);--> statement-breakpoint
ALTER TABLE "catalogue_proposals" DROP CONSTRAINT "catalogue_proposals_photos_ck";--> statement-breakpoint
ALTER TABLE "catalogue_proposals" ADD CONSTRAINT "catalogue_proposals_photos_ck" CHECK (cardinality("catalogue_proposals"."photo_ids") <= 20);--> statement-breakpoint
ALTER TABLE "catalogue_service_pages" DROP CONSTRAINT "catalogue_service_pages_ck";--> statement-breakpoint
ALTER TABLE "catalogue_service_pages" ADD CONSTRAINT "catalogue_service_pages_ck" CHECK ("catalogue_service_pages"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length("catalogue_service_pages"."slug") <= 120 and char_length("catalogue_service_pages"."headline") between 2 and 120 and char_length("catalogue_service_pages"."summary") between 2 and 300 and char_length("catalogue_service_pages"."body") <= 5000 and cardinality("catalogue_service_pages"."image_ids") <= 20 and jsonb_array_length("catalogue_service_pages"."highlights") <= 20 and jsonb_array_length("catalogue_service_pages"."steps") <= 20 and jsonb_array_length("catalogue_service_pages"."faqs") <= 50 and ("catalogue_service_pages"."seo_title" is null or char_length("catalogue_service_pages"."seo_title") <= 70) and ("catalogue_service_pages"."seo_description" is null or char_length("catalogue_service_pages"."seo_description") <= 160) and "catalogue_service_pages"."status" in ('draft', 'published') and ("catalogue_service_pages"."status" = 'draft' or "catalogue_service_pages"."published_at" is not null));--> statement-breakpoint
ALTER TABLE "city_registry" DROP CONSTRAINT "city_registry_ck";--> statement-breakpoint
ALTER TABLE "city_registry" ADD CONSTRAINT "city_registry_ck" CHECK ("city_registry"."slug" ~ '^[a-z]+(-[a-z]+)*$' and char_length("city_registry"."slug") between 2 and 40
        and "city_registry"."state_code" ~ '^[0-9]{2}$'
        and "city_registry"."status" in ('planned', 'live', 'paused')
        and cardinality("city_registry"."pincode_prefixes") <= 200
        and cardinality("city_registry"."aliases") <= 10
        and ("city_registry"."status" = 'planned' or "city_registry"."launched_at" is not null));
