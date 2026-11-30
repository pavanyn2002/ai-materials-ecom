// What document renderers read from other modules (docs/design/templates.md §6), passed in by
// app.ts so the templates module imports no other module's internals. Loading happens before the
// pure render, which keeps rendering deterministic for the data loaded (T2).
import type { LevyCharge } from '../../pricing';

export type RateOwnerRef = { kind: 'platform' | 'org' | 'member'; id: string };

export interface WorkItemFacts {
  id: string;
  name: string;
  unit: string;
  serviceCode: string;
  status: 'active' | 'archived';
  includesMaterials: boolean;
}

export interface UploadSchema {
  category: { id: string; name: string; slug: string };
  leaf: boolean;
  effective: {
    attributes: {
      key: string;
      label: string;
      type: 'text' | 'number' | 'boolean' | 'enum' | 'multi_enum';
      unit?: string | undefined;
      options?: string[] | undefined;
      level: 'product' | 'variant';
      required: boolean;
    }[];
    legalMetrology: boolean;
    bis: { scheme: string; standard: string | null } | null;
    active: boolean;
  };
}

export interface TemplatePorts {
  workItems(ids: readonly string[]): Promise<WorkItemFacts[]>;
  /** The rate each work item gets for these owners in a city at a time (pricing rates.ts). */
  resolveRates(
    owners: readonly RateOwnerRef[],
    workItemIds: readonly string[],
    city: string,
    at: Date,
  ): Promise<Map<string, { rateId: string; cardId: string; owner: string; ratePaise: bigint }>>;
  /** The GST rate for a service's SAC code at a time, in basis points. */
  sacRateBps(serviceCode: string, at: Date): Promise<number>;
  /**
   * The levies besides GST on the service's SAC at a time (adaptability.md §4.2; R3-15): [] when
   * none (as shipped); undefined when one applies and cannot be priced. Absent: no levies.
   */
  sacLevies?(serviceCode: string, at: Date): Promise<LevyCharge[] | undefined>;
  uploadSchema(categoryId: string): Promise<UploadSchema>;
}

/** Who renders, and when: whose rate cards apply (person, organisation, platform). */
export interface RenderContext {
  owners: RateOwnerRef[];
  at: Date;
}
