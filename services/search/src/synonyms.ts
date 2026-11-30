// Search synonyms (docs/design/search.md §2, Q1), in Solr format: `a, b` makes the words
// interchangeable; `a => b` replaces a with b. They apply at search time and live in the index's
// settings, so a change takes effect with the next index (`pnpm --filter @svc/search rebuild`).
// These are the shipped ones: Ops change the list in the Settings console (`search.synonyms.rules`,
// configuration.md S3), each line lowercase ASCII, as the query is folded first.
export const SYNONYMS: readonly string[] = [
  'ply, plywood',
  'wp => waterproof',
  'tiles, tile',
  'laminate, lam',
  'cement, opc',
];
