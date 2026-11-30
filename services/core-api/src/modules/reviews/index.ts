// Reviews public API (docs/design/reviews.md). Other modules reach it only through what is
// exported here.
export * from './rules';
export { customerReviews, reviewReplies, type Review, type ReviewReply } from './schema';
export {
  createReviews,
  type PhotoLink,
  type ReviewPorts,
  type Reviews,
  type ReviewSubject,
} from './service';
export { registerReviewRoutes } from './routes';
// Vendors' replies to their reviews (reviews.md §11, TF-10).
export { createReviewReplies, type PublishedReply, type ReviewReplies } from './replies';
export { registerReviewReplyRoutes } from './routes-replies';
export { REVIEW_PHOTOS, REVIEW_REPLIES, reviewSettings } from './settings';
// Its part in a person's data rights (docs/design/data-rights.md §6).
export { reviewsPersonalData } from './personal-data';
// A vendor's published reviews as scorecard facts (vendor-scorecards.md §6, TP-16).
export { vendorReviewFacts, type ReviewFact } from './vendor-facts';
