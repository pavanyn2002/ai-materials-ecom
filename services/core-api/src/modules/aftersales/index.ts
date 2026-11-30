// Aftersales public API (docs/design/warranties.md): the warranty wallet. Other modules reach it
// only through what is exported here; Commerce and Projects call its hooks through app.ts.
export * from './rules';
export * from './settings';
export { aftersalesWarranties, type Warranty } from './schema';
export {
  createAftersales,
  type Actor,
  type Aftersales,
  type AftersalesPorts,
  type ClaimedLine,
  type Cursor,
  type DeliveredOrder,
  type ServiceSource,
  type SourceInvoice,
} from './service';
export { registerAftersalesRoutes } from './routes';
// AMC plans (docs/design/amc-plans.md).
export * from './amc-rules';
export {
  aftersalesAmcPlans,
  aftersalesAmcPrices,
  aftersalesAmcSubscriptions,
  type AmcPlan,
  type AmcSubscription,
} from './amc-schema';
export { createAmcCatalogue, type AmcCatalogue, type AmcCataloguePorts } from './amc-catalogue';
export { createAmc, type Amc, type AmcPorts } from './amc';
export { registerAmcRoutes } from './routes-amc';
// Service requests and claims (docs/design/warranties.md §3–§7, R2-41).
export * from './request-rules';
export { aftersalesServiceRequests, type ServiceRequest } from './schema';
export {
  createServiceRequests,
  type PreparedJob,
  type RequestPorts,
  type RevisitCalendar,
  type ServiceRequests,
} from './requests';
export { registerServiceRequestRoutes } from './routes-requests';
// Its part in a person's data rights (docs/design/data-rights.md §6).
export { aftersalesPersonalData } from './personal-data';
