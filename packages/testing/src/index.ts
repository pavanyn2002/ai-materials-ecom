// @platform/testing: test-only helpers. Import from tests, never from production code.
export { fakeClock, type FakeClock } from './fake-clock';
export { injectFetch, type Injectable } from './inject-fetch';
export { OPENSEARCH_IMAGE, startOpenSearch, type TestOpenSearch } from './opensearch';
export { drawPng, type Rgb } from './png';
export { startPostgres, type TestPostgres } from './postgres';
