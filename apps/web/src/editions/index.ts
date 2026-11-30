// The products' parts of the pages every product has (docs/design/editions.md §4.4, §8). The
// packaging of a Projects tree points this at `./materials-off` (scripts/product-manifest.json),
// so the shared pages keep one import and the shop's code can be cut (E7).
export * from './materials';
