-- Provider instances from the console (docs/design/adaptability.md §8, R3-32): an e-invoice request
-- keeps the provider instance its document was first sent through, so its later attempts, a
-- duplicate's look-up and its cancellation stay there after a switch. Null is the environment's
-- adapter (EINVOICE_PROVIDER), which every request made before is.
ALTER TABLE "einvoice_requests" ADD COLUMN "provider_instance" text;
