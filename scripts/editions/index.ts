// The products' parts of the shared scripts (docs/design/editions.md §7, §8): the smoke's product
// steps, the products' load fixtures and Wave 1's materials orders. The packaging of a product's
// tree points the other product's line at its `-off` file (scripts/product-manifest.json), so the
// shared scripts keep one import and the other product's scripts are cut (E7).
export * from './materials';
export * from './projects-off';
