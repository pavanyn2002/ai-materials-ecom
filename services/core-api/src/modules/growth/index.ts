// The growth module's public API (docs/design/growth.md): referrals and trade points. Commerce and
// Projects call `onOrderReleased` / `onJobReleased` through ports wired in app.ts. The style quiz
// and profiles (docs/design/style-quiz.md) read boards, orders and collections the same way, and
// recommendations (docs/design/recommendations.md) read baskets, products and offers.
export {
  growthCertAttempts,
  growthCertBadges,
  growthCertChecks,
  growthCertCourses,
  growthCertCourseVersions,
  growthFbtPairs,
  growthFbtRuns,
  growthPointAccounts,
  growthPoints,
  growthReferralCodes,
  growthReferrals,
  growthSettings,
  growthStyleImages,
  growthStyleProfiles,
  growthStyleTerms,
  growthSupplierAttributions,
  growthSupplierInvites,
} from './schema';
// Supplier-led onboarding (docs/design/supplier-invites.md, R2-53).
export {
  createSupplierInvites,
  MAX_PHONES,
  type SupplierInvitePorts,
  type SupplierInvites,
} from './supplier-invites';
export { registerSupplierInviteRoutes } from './routes-supplier-invites';
export {
  createGrowth,
  noSubjects,
  type Growth,
  type GrowthCoupons,
  type ReleasedOrder,
  type SubjectFacts,
} from './service';
export { registerGrowthRoutes } from './routes';
export { createStyleProfiles, type StylePorts, type StyleProfiles } from './style';
export { registerStyleRoutes } from './routes-style';
export {
  createRecommendations,
  type RecommendedCard,
  type RecommendPorts,
  type Recommendations,
} from './recommendations';
export { registerRecommendationRoutes } from './routes-recommendations';
export * from './rules';
export * from './style-rules';
export * from './recommend-rules';
export * from './settings';
// {Brand} Certified (docs/design/certification.md, R3-09).
export {
  createCertification,
  type CertActor,
  type CertificationPorts,
  type Certification,
  type CheckableJob,
} from './certification';
export { registerCertificationRoutes } from './routes-certification';
export * from './certification-rules';
export * from './certification-settings';
// Its part in a person's data rights (docs/design/data-rights.md §6).
export { growthPersonalData } from './personal-data';
