// Settings public API (docs/design/configuration.md §6). Modules declare their settings with
// `defineSetting` in their own `settings.ts` and read them through `SettingsReader`; the pure rules
// are exported for their tests. Nothing else reaches into this module.
export * from './types';
export * from './registry';
export * from './resolve';
export * from './activation-rules';
export * from './policy-rules';
export * from './group-rules';
export * from './registry-services';
export * from './registry-brand';
export * from './registry-cookies';
export * from './registry-compliance';
export { configRevision, configValues, type ConfigValue } from './schema';
export {
  createSettings,
  shippedSettings,
  type ConfigRevisionCounter,
  type SettingRef,
  type Settings,
  type SettingsEditor,
  type SettingsReader,
  type SettingsTxReader,
  type SettingVersionRecorder,
  type VersionedValue,
} from './service';
export { registerSettingsAdminRoutes, settingsActorOf } from './routes-admin';
// Rule packs (S5).
export * from './pack-envelope';
export * from './pack-rules';
export { configPacks, configReminders, type ConfigPack } from './pack-schema';
export { createRulePacks, type PackTables, type RulePacks } from './packs';
export { registerSettingsPackRoutes } from './routes-packs';
export { registerSettingsRoutes } from './routes';
export { platformOf, PlatformDto, registerPlatformRoutes } from './routes-platform';
export * from './features';
