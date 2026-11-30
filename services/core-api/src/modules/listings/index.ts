// The listings module's public API (docs/design/listing-extraction.md): the AI suggestion of a
// product's details, the jargon dictionary and the listing checks. Other modules reach it only
// through what is exported here; it reaches them through its ports.
export { LISTING_EXTRACT_PROMPT, MAX_EXTRACTION_PHOTOS } from './prompt';
export type { CategoryFacts, ListingPorts, OfferFacts } from './ports';
export * as listingRules from './rules';
export { registerListingRoutes } from './routes';
export { listingFlags, listingJargon } from './schema';
export { JARGON_SEED } from './seeds';
export { createListings, listingSubject, type Listings, type SuggestionView } from './service';
export { listingSettings } from './settings';
