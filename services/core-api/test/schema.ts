// Every core-api table, for tests: the shared base's (src/db/schema.ts) and each product's, beside
// its builder (editions.md §4.2). A product cut (FE-06) keeps both lines, as it keeps the other
// product's tables (E3); the tests that use those tables go with that product.
export * from '../src/db/schema';
export * from '../src/editions/materials/schema';
export * from '../src/editions/projects/schema';
