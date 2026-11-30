// What the products give the shared base and each other (editions.md §4.2, §5; E7). Each product's
// builder (`materials.ts`, `projects.ts`) builds its modules and gives the shared modules the
// readers below; with the product off, its `-off.ts` gives the same readers answering as if the
// product held nothing. Every type here is the shared base's own, so this file, the `-off` files
// and every shared file compile in a product cut without the other (FE-06).
//
// The links between the two products (§5) are `BothLinks`: each builder adds to it, by
// augmentation, what it reads of the other, and `both.ts` builds them in Combined only.
import type { AiPrompt } from '@platform/ai';
import type { ZodApp } from '@platform/http';
import type { AnyAdapter } from '@platform/kernel/providers';
import type { DocumentKind } from '@platform/templating/documents';
import type { ApprovalProcess, CustomRecordType, DraftCheck, ItemKind } from '../modules/customise';
import type { SettingDefinition, SettingGroup } from '../modules/settings';
import type { StatementPorts } from '../modules/statement';
import type { SupportPorts } from '../modules/support';
import type { Wiring } from '../module-bag';
import type { AuthzOptions } from '@platform/authz';
import type { Clock } from '@platform/kernel';
import type { Customise } from '../modules/customise';
import type { PinnedProviderSets } from '../providers-wiring';
import type {
  MaterialsPersonalData,
  MaterialsServer,
  PersonalDataBase,
  ProjectsPersonalData,
  ProjectsServer,
  ServerDepsKit,
  ServerKit,
} from './server-kit';
import type { MaterialsReaders, ProjectsReaders } from './readers';

/** Readers of Materials that the shared modules use (§4.2): empty with Materials off. */
export interface MaterialsLinks extends MaterialsReaders {
  /** The statement's orders, the customer's own (TF-UI-11); a project's names only its id. */
  statementSubjects: StatementPorts['subjects'];
  /** A ticket's orders (support.md S2, C7): whose and where. */
  support: Pick<SupportPorts, 'orderCustomer'> & {
    placeOfOrder(orderId: string): ReturnType<SupportPorts['placeOf']>;
  };
}

/** Readers of Projects that the shared modules use (§4.2): empty with Projects off. */
export interface ProjectsLinks extends ProjectsReaders {
  /** The statement's milestones, fees, jobs, bookings and design fees, the customer's own. */
  statementSubjects: StatementPorts['subjects'];
  /** The service of each of the customer's own projects among the ids. */
  projectServices(customerId: string, ids: readonly string[]): Promise<Map<string, string>>;
  /** A ticket's projects, milestones and quick jobs (support.md S2, S5, C7). */
  support: Pick<
    SupportPorts,
    'projectCustomer' | 'milestoneProject' | 'quickJobCustomer' | 'raiseIssue'
  > & {
    placeOfProject(projectId: string): ReturnType<SupportPorts['placeOf']>;
    placeOfQuickJob(quickJobId: string): ReturnType<SupportPorts['placeOf']>;
  };
}

/**
 * The links between the products (§5), in Combined only: each product's builder declares what it
 * reads of the other (`declare module './links'`), and `both.ts` builds it. Absent in a single
 * edition, where each link answers its stub.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- each builder adds its links
export interface BothLinks {}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the gateway's own prompt type
type Prompt = AiPrompt<any, any>;

/**
 * What a product adds to the shared registries (registries.ts): each list goes in its named place,
 * so Combined keeps the registries' order (`test/route-snapshot.json`).
 */
export interface MaterialsRegistry {
  prompts: { boqMatch: readonly Prompt[]; drafts: readonly Prompt[]; late: readonly Prompt[] };
  settings: {
    commerce: readonly SettingDefinition[];
    listing: readonly SettingDefinition[];
    logistics: readonly SettingDefinition[];
    board: readonly SettingDefinition[];
    ads: readonly SettingDefinition[];
    posLimit: readonly SettingDefinition[];
    rental: readonly SettingDefinition[];
  };
  groups: { logistics: readonly SettingGroup[]; commerce: readonly SettingGroup[] };
  approvals: { campaign: readonly ApprovalProcess[]; goodwill: readonly ApprovalProcess[] };
  documents: readonly DocumentKind[];
  adapters: readonly AnyAdapter[];
  customRecords: readonly CustomRecordType[];
}

export interface ProjectsRegistry {
  prompts: { inspection: readonly Prompt[]; quotes: readonly Prompt[] };
  settings: {
    projects: readonly SettingDefinition[];
    enquiry: readonly SettingDefinition[];
    feedback: readonly SettingDefinition[];
    toolkitLimit: readonly SettingDefinition[];
    scorecard: readonly SettingDefinition[];
    design: readonly SettingDefinition[];
    late: readonly SettingDefinition[];
  };
  groups: { projects: readonly SettingGroup[] };
  approvals: { projects: readonly ApprovalProcess[]; late: readonly ApprovalProcess[] };
  documents: readonly DocumentKind[];
  adapters: readonly AnyAdapter[];
  kinds: {
    stageTemplate: readonly ItemKind[];
    enquiryLine: readonly ItemKind[];
    late: readonly ItemKind[];
  };
  /** Draft checks of the product's kinds (customise's `draftChecks`). */
  draftChecks: (db: Wiring['deps']['db']) => Readonly<Record<string, DraftCheck>>;
  customRecords: readonly CustomRecordType[];
}

/** A product's routes by name: app.ts places each in the order the routes were always registered. */
export type ProductRoutes<K extends string> = Readonly<Record<K, (app: ZodApp, w: Wiring) => void>>;

/** Route groups each product registers (app.ts's ROUTES names them). */
export type MaterialsRouteName =
  | 'ads'
  | 'commerce'
  | 'listings'
  | 'logistics'
  | 'pos'
  | 'sellerapi'
  | 'boards'
  | 'rooms'
  | 'rentals';
export type ProjectsRouteName =
  | 'projects'
  | 'feedback'
  | 'projectsStyleTags'
  | 'toolkit'
  | 'enquiries'
  | 'scorecards'
  | 'design'
  | 'labour'
  | 'permits'
  | 'costing'
  | 'plant'
  | 'reports';

/** A module's wiring: what it adds to the bag (module-bag.ts). */
type Wire = (w: Wiring) => object;

/** What a product's builder module exports (`materials.ts`, loaded by name in load.ts). */
export interface MaterialsBuilder {
  registry: MaterialsRegistry;
  routes: ProductRoutes<MaterialsRouteName>;
  /** The product's modules in build order, after the shared modules' first stage. */
  wirings: readonly Wire[];
  /** The readers the shared modules take of the product, built after its modules. */
  links(w: Wiring): MaterialsLinks;
  /** Sellers' API keys: an address sending made-up keys is refused first (seller-api.md Q4). */
  apiKeyCallerLimit(options: {
    clock: Clock;
    limit?: number | undefined;
  }): NonNullable<AuthzOptions['limitApiKeyCaller']>;
  /** The carrier's providers, pinned to the instance that started a shipment (adaptability.md §8). */
  pinnedProviders(deps: Wiring['deps']): Partial<PinnedProviderSets>;
  /** Its personal data in every edition of a build that holds it (data-rights.md §6, E2). */
  personalData(base: PersonalDataBase): MaterialsPersonalData;
  /** Its part of `pnpm start`: its dependencies, then its jobs and event handlers. */
  server: {
    deps(kit: ServerDepsKit): Partial<Wiring['deps']>;
    start(kit: ServerKit): MaterialsServer;
  };
}

export interface ProjectsBuilder {
  registry: ProjectsRegistry;
  routes: ProductRoutes<ProjectsRouteName>;
  wirings: readonly Wire[];
  links(w: Wiring): ProjectsLinks;
  /** The roles that need their own clear background check on a customer's site (pro-team.md T5). */
  checkedOnSite: ReadonlySet<string>;
  /** E-signature providers, pinned to the instance that started a contract (adaptability.md §8). */
  pinnedProviders(deps: Wiring['deps']): Partial<PinnedProviderSets>;
  /** Its personal data in every edition of a build that holds it (data-rights.md §6, E2). */
  personalData(base: PersonalDataBase): ProjectsPersonalData;
  /** Its part of `pnpm start`: its dependencies, then its jobs and event handlers. */
  server: {
    deps(kit: ServerDepsKit): Partial<Wiring['deps']>;
    start(kit: ServerKit): ProjectsServer;
  };
  /** The shipped stage templates, for the seed scripts (adaptability.md §5.1). */
  seedStageTemplates(customise: Pick<Customise, 'history' | 'create'>): Promise<number>;
}

/** The links between the products (`both.ts`), built in Combined after both products. */
export interface BothBuilder {
  links(w: Wiring): BothLinks;
}
