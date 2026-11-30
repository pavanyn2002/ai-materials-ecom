// Logistics public API (docs/design/logistics.md): serviceability, freight and the delivery
// promise, shipments, tracking and proof of delivery, e-way bills. Other modules reach it only
// through what is exported here; Commerce's calls are listed in the design's §6.
import type { ZodApp } from '@platform/http';
import type { Clock } from '@platform/kernel';
import { staticProviderSet, switchingProvider, type ProviderSet } from '@platform/kernel/providers';
import type { Db } from '@platform/outbox';
import { unavailableLogistics } from './mock';
import type { LogisticsPorts } from './ports';
import type { SettingsEditor } from '../settings';
import type { CarrierOf, LogisticsProvider } from './provider';
import { createPickups } from './pickups';
import { createQuotes } from './quotes';
import { registerLogisticsPublicRoutes } from './routes';
import { registerLogisticsAdminRoutes } from './routes-admin';
import { registerPickupRoutes } from './routes-pickups';
import { createSettings } from './settings';
import { createShipments } from './shipments';
import { shipmentStore } from './store';
import { createTracking } from './tracking';

export * from './rules';
export * from './pickup-rules';
export * from './vehicle-rules';
export * from './register';
export type * from './ports';
export {
  LogisticsUnavailableError,
  type CarrierOf,
  type DeliveryAddress,
  type EwayBillInvoice,
  type Headers,
  type LogisticsProvider,
  type ProofOfDelivery,
  type ProviderParcel,
  type ShipAddress,
  type TrackingEvent,
} from './provider';
export {
  MOCK_FREIGHT_ZONES,
  MOCK_PARCEL_ZONES,
  MOCK_SIGNATURE_HEADER,
  MOCK_TIMESTAMP_HEADER,
  mockLogistics,
  mockPickupCode,
  unavailableLogistics,
  type MockLogistics,
  type MockZone,
} from './mock';
export {
  logisticsHolidays,
  logisticsParcelDefaults,
  logisticsShipments,
  logisticsTrackingEvents,
  logisticsVehicleBands,
  type Shipment,
} from './schema';
// The part in a person's data rights (docs/design/data-rights.md §6).
export { logisticsPersonalData, type ShipmentReference } from './personal-data';
export type { ConsignmentInput, ConsignmentQuote } from './quotes';
export type { BookShipment, CreateShipment } from './shipments';
export type { Pickups } from './pickups';
export { SYSTEM as LOGISTICS_SYSTEM, type Actor as LogisticsActor } from './store';

export interface LogisticsDeps {
  db: Db;
  clock: Clock;
  /** The environment's carrier; unset (and no instance) means 503s and the webhook 404s. */
  provider?: LogisticsProvider | undefined;
  /**
   * The carriers from the console (adaptability.md §8): new shipments go to the instance taking
   * new work, booked ones finish on theirs. Unset: the environment's carrier alone.
   */
  providers?: ProviderSet<LogisticsProvider> | undefined;
  ports: LogisticsPorts;
  /**
   * The settings register: freight's SAC and margin, the e-way bill threshold (S2), the working
   * week, the pickup gap and the vehicle bands (S3).
   */
  register: SettingsEditor;
  /** core-api's hash key (base64, `CORE_API_HMAC_KEY`): pickup codes' digests (pickup-otp.md P2). */
  pickupCodeKey: string;
}

/** Logistics' services, wired once: the app's routes and the server's jobs share their shape. */
export function createLogistics(deps: LogisticsDeps) {
  const providers = deps.providers ?? staticProviderSet('logistics', deps.provider, (p) => p.name);
  /** Quotes and checks for new work: the instance taking it at the time of each call. */
  const provider = switchingProvider(providers, unavailableLogistics());
  /** In-flight work: the carrier that took the shipment, or an outage while it cannot. */
  const carrierOf: CarrierOf = (shipment) =>
    providers.of(shipment.providerInstance) ?? unavailableLogistics();
  const settings = createSettings(deps);
  const quotes = createQuotes({
    clock: deps.clock,
    provider,
    ports: deps.ports,
    settings,
    register: deps.register,
  });
  const store = shipmentStore(deps.db, deps.clock);
  const shipments = createShipments({
    db: deps.db,
    clock: deps.clock,
    providers,
    carrierOf,
    quotes,
    settings,
    register: deps.register,
    store,
    pickupCodeKey: deps.pickupCodeKey,
  });
  const tracking = createTracking({
    db: deps.db,
    clock: deps.clock,
    carrierOf,
    ports: deps.ports,
    store,
  });
  const pickups = createPickups({
    db: deps.db,
    clock: deps.clock,
    carrierOf,
    store,
    tracking,
    key: deps.pickupCodeKey,
  });
  return {
    /** The carrier taking new work now, or none (Commerce's "is delivery offered"). */
    get provider(): LogisticsProvider | undefined {
      return providers.current()?.provider;
    },
    /** Every carrier: the one taking new work and those finishing theirs (§8). */
    providers,
    settings,
    quotes,
    shipments,
    tracking,
    /** pickup-otp.md: the driver's code at the seller's door. */
    pickups,
    /** The job (§7): deliveries waiting for their proof, then the poll fallback. */
    sweep: async () => (await tracking.retryPending()) + (await tracking.pollDue()),
  };
}

export type Logistics = ReturnType<typeof createLogistics>;

export function registerLogisticsRoutes(app: ZodApp, logistics: Logistics, deps: LogisticsDeps) {
  registerLogisticsPublicRoutes(app, {
    clock: deps.clock,
    quotes: logistics.quotes,
    tracking: logistics.tracking,
    providers: logistics.providers,
  });
  registerLogisticsAdminRoutes(app, {
    clock: deps.clock,
    quotes: logistics.quotes,
    shipments: logistics.shipments,
    tracking: logistics.tracking,
    settings: logistics.settings,
    ports: deps.ports,
  });
  registerPickupRoutes(app, {
    clock: deps.clock,
    pickups: logistics.pickups,
    settings: logistics.settings,
  });
}
// What a shipment carries and where, for the city guard (cities.md C7).
export { shipmentPlaces } from './places';
// Its provider adapters (adaptability.md §8, R3-32).
export { LOGISTICS_ADAPTERS } from './adapters';
