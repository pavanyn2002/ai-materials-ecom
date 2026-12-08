// What server.ts gives each product's server part (editions.md §4.2, E7): the clients and settings
// a product's dependencies are made from, then the modules, job signals and edition its jobs and
// event handlers run with. Types only, the shared base's own, so server.ts compiles in a product
// cut (FE-06); each builder's `server` part (editions/<product>/server.ts) fills them.
import type { KnownEvent } from '@platform/contracts';
import type { createCommsClient } from '@platform/contracts/clients/comms';
import type { createIdentityClient } from '@platform/contracts/clients/identity';
import type { createPaymentsClient } from '@platform/contracts/clients/payments';
import type { Clock, EditionPart } from '@platform/kernel';
import type { Logger } from '@platform/kernel/logger';
import type { Db, Tx } from '@platform/outbox';
import type { PersonalDataPart } from '../modules/privacy';
import type { CoreProviders } from '../modules/providers';
import type { intentExpiry, Settings } from '../modules/settings';
import type { Config } from '../config';
import type { CoreApiDeps, CoreModules } from '../app';

/** What a product's dependencies are made from, before the app is built. */
export interface ServerDepsKit {
  config: Config;
  logger: Logger;
  clock: Clock;
  payments: ReturnType<typeof createPaymentsClient> | undefined;
  comms: ReturnType<typeof createCommsClient> | undefined;
  identity: ReturnType<typeof createIdentityClient>;
  /** An intent's time to pay, from the register (configuration.md S3). */
  expiry: (method: 'checkout' | 'bank_transfer') => ReturnType<typeof intentExpiry>;
  /** Comms' answer to a thread call, as an error the routes understand. */
  threadFailure: (
    doing: string,
    status: number,
    error: { error?: { code?: string; message?: string } } | undefined,
  ) => Error;
}

/** What a product's jobs and event handlers run with, once the app is built. */
export interface ServerKit {
  config: Config;
  logger: Logger;
  db: Db;
  settings: Settings;
  clock: Clock;
  deps: CoreApiDeps;
  m: CoreModules;
  providers: CoreProviders;
  /** Whether a part is on in this deployment's edition. */
  on(part: EditionPart): boolean;
  /** The jobs' signal for a part: already aborted when the part is off, so its jobs never run. */
  jobsOf(part: EditionPart): AbortSignal;
}

/** One event handler stage, inside the consumer's transaction. */
export type EventStage = (event: KnownEvent, tx: Tx) => Promise<void>;

/** Materials' jobs, and its event handlers in the places the consumer runs them. */
export interface MaterialsServer {
  jobs: readonly Promise<unknown>[];
  /** Goods orders' moves (materials-orders.md). */
  commerceEvents: EventStage;
  /** Seller orders' and payouts' moves become sellers' webhooks (seller-api.md §5.1). */
  sellerApiEvents: EventStage;
}

/** Projects' jobs, and its event handlers in the places the consumer runs them. */
export interface ProjectsServer {
  jobs: readonly Promise<unknown>[];
  /** Milestones, holdbacks, delay credits, quick jobs and installations, first. */
  workEvents: EventStage;
  /** A toolkit link's hold (toolkit.md §5). */
  toolkitEvents: EventStage;
  /** Billing, enquiries, inspection fees, design fees and the CRM hand-off, last of Projects'. */
  lateEvents: EventStage;
}

/** What a module's personal-data part reads (data-rights.md §6). */
export interface PersonalDataBase {
  db: Db;
  clock: Clock;
}

/** Materials' personal-data parts, each placed by name in the erasure order (privacy-ports.ts). */
export interface MaterialsPersonalData {
  commerce: PersonalDataPart;
  logistics: PersonalDataPart;
  boards: PersonalDataPart;
  rooms: PersonalDataPart;
  rentals: PersonalDataPart;
  /** A person's missing-product requests (buyer-extras.md DL11). */
  catalogue: PersonalDataPart;
}

/** Projects' personal-data parts, each placed by name in the erasure order (privacy-ports.ts). */
export interface ProjectsPersonalData {
  projects: PersonalDataPart;
  feedback: PersonalDataPart;
  enquiries: PersonalDataPart;
  design: PersonalDataPart;
  permits: PersonalDataPart;
}
