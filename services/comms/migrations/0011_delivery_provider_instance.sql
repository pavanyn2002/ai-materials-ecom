-- The provider instance that sent each delivery (docs/design/adaptability.md §8, R3-33): its
-- receipts are taken from that instance's webhooks only; null for the environment's provider.
ALTER TABLE "channel_deliveries" ADD COLUMN "provider_instance" text;
