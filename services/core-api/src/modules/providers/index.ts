// Providers public API (docs/design/adaptability.md §8): the `provider_instance` kind, its test
// connection and activation guard, and core-api's running instances. Each module declares its own
// adapters (`defineAdapter`, `@platform/kernel/providers`) and app.ts lists them.
export * from './kind';
export { providerTests, type ProviderTest } from './schema';
export {
  createCoreProviders,
  createProviderTests,
  providerTestGuard,
  PROVIDERS_REFRESH_MS,
  TEST_FRESH_MS,
  type CoreProviders,
  type ProviderTests,
  type RemoteTester,
  type TestOutcome,
} from './service';
export { PROVIDER_TESTS_PER_MINUTE, registerProviderRoutes } from './routes';
