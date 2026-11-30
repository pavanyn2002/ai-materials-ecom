// The IRP's payload builders (docs/design/adaptability.md §4.4, §4.6) live in
// `@platform/contracts/einvoice-payload` since R3-19, so core-api's rule packs check their
// `einvoicePayload` golden cases with the builder Payments registers documents with (§4.5).
export * from '@platform/contracts/einvoice-payload';
