// Tables only: this product leaves the module out but keeps its tables (editions.md E3), so
// the schema and the migrations still describe every table. Written by package-product.ts.
export { inclusiveSplit, refundFor } from './rules';
export type { CancellationRule } from './rules';
export * from './schema';
