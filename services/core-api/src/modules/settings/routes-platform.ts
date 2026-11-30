// The deployment mode, read-only (docs/design/platform-mode.md §4, TV-01): Ops' page shows the
// mode the services started in, what each mode turns on, and the settings whose shipped default
// depends on it. Nothing here changes the mode: it is the environment's, read once at start.
import type { ZodApp } from '@platform/http';
import {
  DEFAULT_EDITION,
  type Edition,
  EDITION_PART_NAMES,
  featuresOf,
  OPERATOR_OF,
  partsOf,
  PLATFORM_EDITIONS,
  PLATFORM_FEATURE_NAMES,
  PLATFORM_FEATURES,
  PLATFORM_MODES,
  type PlatformMode,
} from '@platform/kernel';
import { z } from 'zod';
import { featureViews, type FeatureEntry, type FeatureView } from './features';
import type { Settings } from './service';

const Mode = z.enum(PLATFORM_MODES).describe('saas: a marketplace; company: one company owns it');
const Feature = z.enum(PLATFORM_FEATURE_NAMES as [string, ...string[]]);
const EditionDto = z
  .enum(PLATFORM_EDITIONS)
  .describe('combined: the whole platform; materials or projects: one product (editions.md)');
const Part = z.enum(EDITION_PART_NAMES as [string, ...string[]]);

/** What the apps read beside the public settings: the mode and what it turns on. */
export const PlatformDto = z.object({
  mode: Mode,
  operator: z
    .enum(['marketplace', 'company'])
    .describe('Who runs the deployment: the marketplace operator, or the company itself'),
  features: z.record(Feature, z.boolean()),
  edition: EditionDto,
  /** Each part's state in this edition (editions.md §4.1): the apps hide what is off. */
  parts: z.record(Part, z.boolean()),
});

export const platformOf = (
  mode: PlatformMode,
  edition: Edition = DEFAULT_EDITION,
): z.infer<typeof PlatformDto> => ({
  mode,
  operator: OPERATOR_OF[mode],
  features: featuresOf(mode),
  edition,
  parts: partsOf(edition),
});

/** §6: every feature's view now, for Ops' page and (its `on`) the apps. */
export function viewsNow(
  settings: Settings,
  catalogue: readonly FeatureEntry[],
  mode: PlatformMode,
): FeatureView[] {
  const byKey = new Map(settings.definitions().map((d) => [d.key, d]));
  return featureViews(
    catalogue,
    (key) => byKey.get(key)!,
    (d) => settings.at(d),
    mode,
  );
}

const FeatureViewDto = z.object({
  key: z.string(),
  label: z.string(),
  group: z.string(),
  does: z.string(),
  suits: z.array(Mode),
  defaults: z.record(Mode, z.boolean()),
  value: z.boolean(),
  gateOn: z.boolean(),
  gate: Feature.nullable(),
  on: z.boolean(),
  businessOverride: z.boolean(),
  dependsOn: z.array(z.string()),
  missing: z.array(z.string()),
  reviewFirst: z.boolean(),
  immediate: z.boolean(),
  approval: z.enum(['one', 'two']).describe('How many people a change takes'),
});

export function registerPlatformRoutes(
  app: ZodApp,
  settings: Settings,
  mode: PlatformMode,
  catalogue: readonly FeatureEntry[] = [],
  edition: Edition = DEFAULT_EDITION,
) {
  // TP-00: the Features page: every optional feature, its defaults per mode and its value now.
  app.get(
    '/admin/features',
    {
      config: { auth: { permission: 'config:read', kinds: ['staff'] } },
      schema: {
        operationId: 'adminFeatures',
        tags: ['settings'],
        response: { 200: PlatformDto.extend({ catalogue: z.array(FeatureViewDto) }) },
      },
    },
    async () => ({
      ...platformOf(mode, edition),
      catalogue: viewsNow(settings, catalogue, mode),
    }),
  );

  app.get(
    '/admin/platform',
    {
      config: { auth: { permission: 'config:read', kinds: ['staff'] } },
      schema: {
        operationId: 'adminPlatform',
        tags: ['settings'],
        response: {
          200: PlatformDto.extend({
            /** Every feature's state in each mode, this deployment's or not. */
            table: z.array(z.object({ feature: Feature, saas: z.boolean(), company: z.boolean() })),
            /** Settings whose shipped default depends on the mode, with the value in force now. */
            modeDefaults: z.array(
              z.object({
                key: z.string(),
                label: z.string(),
                group: z.string(),
                defaults: z.partialRecord(Mode, z.unknown()),
                value: z.unknown(),
              }),
            ),
          }),
        },
      },
    },
    async () => ({
      ...platformOf(mode, edition),
      table: PLATFORM_FEATURE_NAMES.map((feature) => ({
        feature,
        ...PLATFORM_FEATURES[feature],
      })),
      modeDefaults: settings
        .definitions()
        .filter((d) => d.modeDefaults)
        .map((d) => ({
          key: d.key,
          label: d.label,
          group: d.group,
          defaults: { ...d.modeDefaults },
          value: settings.at(d),
        })),
    }),
  );
}
