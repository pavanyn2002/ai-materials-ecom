// The drift report's route (docs/design/adaptability.md §10.4, R3-39): a package file compared
// with what is in force here, without importing it. `pnpm config:diff` and `pnpm config:promote`
// call it; reading needs `customise:read` (settings also `config:read`, the service's check).
import type { ZodApp } from '@platform/http';
import { z } from 'zod';
import { settingsActorOf } from '../settings';
import { ORIGINS, type ComparePackage } from './package-compare';
import { ENTRY_CHANGES, MAX_PACKAGE_BYTES } from './package-rules';

const READ = { auth: { permission: 'customise:read', kinds: ['staff'] } } as const;
/** A comparison reads every definition of the package's kinds: a person's pace. */
const HEAVY = { rateLimit: { max: 30, timeWindow: '1 minute' } } as const;

const ProvenanceDto = z.object({
  /** `import`: drafted by a configuration import; `seed`: the platform's; `person`: by hand. */
  origin: z.enum(ORIGINS),
  importId: z.string().nullable(),
  createdBy: z.string(),
});
const HereDto = z.object({
  revision: z.number().int().nullable(),
  checksum: z.string(),
  provenance: ProvenanceDto,
});
const FieldChangeDto = z.object({
  path: z.string(),
  /** Absent: the field is added. */
  before: z.unknown().optional(),
  /** Absent: the field is removed. */
  after: z.unknown().optional(),
});

const DriftReportDto = z.object({
  package: z.object({
    packageId: z.string(),
    packageVersion: z.number().int(),
    producedAt: z.string(),
    release: z.string(),
    environment: z.string(),
    kinds: z.array(z.string()),
    includesEnvironment: z.boolean(),
  }),
  here: z.object({ version: z.string(), environment: z.string() }),
  entries: z.array(
    z.object({
      kind: z.string(),
      key: z.string(),
      change: z.enum(ENTRY_CHANGES),
      reason: z.string().nullable(),
      here: HereDto.nullable(),
      diff: z.object({ changes: z.array(FieldChangeDto), truncated: z.boolean() }),
    }),
  ),
  /** In force here, of the package's kinds, and not in the package. */
  onlyHere: z.array(HereDto.extend({ kind: z.string(), key: z.string() })),
  byHand: z.number().int(),
});

export function registerConfigDriftRoutes(app: ZodApp, compare: ComparePackage): void {
  app.post(
    '/admin/customise/packages/compare',
    {
      config: { ...READ, ...HEAVY },
      bodyLimit: MAX_PACKAGE_BYTES * 2,
      schema: {
        operationId: 'compareConfigPackage',
        tags: ['customise'],
        /** A package file's text, as exported; nothing is stored. */
        body: z.object({ content: z.string().min(2).max(MAX_PACKAGE_BYTES) }),
        response: { 200: DriftReportDto },
      },
    },
    async (request) => compare(request.body.content, settingsActorOf(request)),
  );
}
