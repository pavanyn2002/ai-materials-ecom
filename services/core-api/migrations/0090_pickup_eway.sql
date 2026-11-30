ALTER TABLE "commerce_reorders" ADD COLUMN "last_attempted_at" timestamp with time zone;--> statement-breakpoint
-- Store pickup above Rs 50,000 (trade-extras.md E4, gst-services.md G2): the goods still move under
-- an e-way bill, made with the buyer's vehicle or the seller's own, so no pickup is exempt.
ALTER TABLE materials_orders DROP CONSTRAINT materials_orders_ck;--> statement-breakpoint
ALTER TABLE materials_orders ADD CONSTRAINT materials_orders_ck CHECK (
  status IN ('pending_payment', 'paid', 'confirmed', 'dispatched', 'delivered', 'claimed',
    'released', 'refunding', 'refunded', 'cancelled', 'returning')
  AND (cancelled_by IS NULL OR cancelled_by IN ('customer', 'seller', 'staff', 'system'))
  AND site_state_code ~ '^[0-9]{2}$'
  AND pincode ~ '^[1-9][0-9]{5}$'
  AND jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 100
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
);
