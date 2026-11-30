// GST services (docs/design/gst-services.md): the provider, its mock and the lookup route.
export { mockGstServices } from './mock';
export {
  GstServicesUnavailableError,
  type EwayBillInvoice,
  type EwayBillRequest,
  type GstinRecord,
  type GstinStatus,
  type GstServices,
  unavailableGstServices,
} from './provider';
export { GSTIN, registerGstRoutes } from './routes';
// Its provider adapters (adaptability.md §8, R3-32).
export { GST_ADAPTERS } from './adapters';
