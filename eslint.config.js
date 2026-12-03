// Workspace lint config. The boundaries section enforces plan §5.6 / decision S14:
// strict module boundaries are a CI failure, not a convention. Exceptions need an ADR.
import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Element types. Order matters: the first matching pattern wins.
const ELEMENTS = [
  { type: 'app', pattern: 'apps/*', capture: ['name'] },
  // core-api modules (plan §5.6): reachable only through their index.ts.
  // partialMatch: false matches from the repository root, so an app route such as
  // apps/web/src/app/services is never mistaken for a service.
  {
    type: 'core-module',
    pattern: 'services/core-api/src/modules/*',
    partialMatch: false,
    capture: ['module'],
  },
  { type: 'service', pattern: 'services/*', partialMatch: false, capture: ['name'] },
  // Brand-dependent packages (@brand/*).
  { type: 'brand-config', pattern: 'packages/brand-config' },
  { type: 'brand-ui', pattern: 'packages/{design-tokens,ui}' },
  // The site's components on React Aria (ADR-0025 D4): above the tokens, below the apps.
  { type: 'site-ui', pattern: 'packages/site-ui' },
  // Brand-independent packages (@platform/*). "shared" is safe for browsers and servers;
  // "server" is for services only.
  {
    type: 'platform-shared',
    pattern: 'packages/{contracts,kernel,analytics,templating,attribution}',
  },
  {
    type: 'platform-server',
    pattern: 'packages/{db-kit,outbox,authz,http,testing,telemetry,ai}',
  },
  // The company setup kit (FE-10): tooling run from the repository, never by an app or a service.
  { type: 'tooling', pattern: 'packages/company-kit' },
];

const to = (...types) => ({ to: { element: { types: { anyOf: types } } } });

// Who may import whom. Everything not listed is denied.
const POLICIES = [
  // Apps talk to services only through generated clients in @platform/contracts.
  {
    from: { element: { type: 'app' } },
    allow: to('brand-config', 'brand-ui', 'site-ui', 'platform-shared'),
  },
  // Services never import other services or UI.
  {
    from: { element: { types: { anyOf: ['service', 'core-module'] } } },
    allow: to('brand-config', 'platform-shared', 'platform-server'),
  },
  // A core-api module is reachable only through its index.ts (plan §5.6, ADR-0007).
  {
    from: { element: { types: { anyOf: ['service', 'core-module'] } } },
    allow: { to: { element: { type: 'core-module', fileInternalPath: 'index.ts' } } },
  },
  { from: { element: { type: 'brand-config' } }, allow: to('platform-shared') },
  {
    from: { element: { type: 'brand-ui' } },
    allow: to('brand-config', 'brand-ui', 'platform-shared'),
  },
  {
    from: { element: { type: 'site-ui' } },
    allow: to('brand-config', 'brand-ui', 'site-ui', 'platform-shared'),
  },
  { from: { element: { type: 'platform-shared' } }, allow: to('platform-shared') },
  {
    from: { element: { type: 'platform-server' } },
    allow: to('platform-shared', 'platform-server'),
  },
  { from: { element: { type: 'tooling' } }, allow: to('brand-config', 'platform-shared') },
];

// ADR-0025 D1: Tailwind's palette is off and colour comes only from the tokens' roles. A literal
// colour in a class (`bg-[#134686]`, `text-[rgb(0_0_0)]`, `shadow-[0_1px_#000]`, `[color:#fff]`)
// would bypass the tokens, the contrast tests and the deployment's runtime colours. Matched in any
// string or template, so classes built with `tv()` or joined by hand are caught too. (esquery's
// regex cannot hold a slash, so the pattern has none.)
const ARBITRARY_COLOUR = String.raw`(^|[\s:!])(-?[a-z][a-z0-9-]*-)?\[[^\]\s]*(#[0-9a-fA-F]{3,8}|(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\()`;
const ARBITRARY_COLOUR_MESSAGE =
  'No literal colours in classes (ADR-0025 D1): use a role (bg-brand, text-ink-muted) or a palette step.';

// Deployables are never dependencies. Without this, an import of a service that has no
// resolvable entry point would be "unknown" and slip past the boundaries rule.
const DEPLOYABLES = {
  group: ['@svc/*', '@app/*'],
  message:
    'Services and apps are deployables, not libraries. Call a service through its generated client in @platform/contracts.',
};

export default defineConfig(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/.turbo/**',
      '**/coverage/**',
      '.claude/**',
      'graphify-out/**',
      '**/next-env.d.ts',
      // Generated from the apps' catalogues (`pnpm contracts:generate`, R3-34).
      'packages/contracts/src/i18n-manifests/**',
      '**/test-results/**',
      '**/playwright-report/**',
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      // Allow `const { secret: _secret, ...rest } = x` and `_unused` parameters.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    // k6 load tests (R1-52) run in k6's own JavaScript runtime, not Node.
    files: ['scripts/load/**'],
    languageOptions: {
      globals: { open: 'readonly', __ENV: 'readonly', __VU: 'readonly', __ITER: 'readonly' },
    },
  },
  {
    files: ['apps/**', 'services/**', 'packages/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [DEPLOYABLES] }] },
  },
  {
    // Browser code: the logger subpath pulls in pino and Node streams.
    files: [
      'apps/**',
      'packages/{brand-config,design-tokens,ui,site-ui,contracts,analytics,attribution}/src/**',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [DEPLOYABLES],
          paths: [
            {
              name: '@platform/kernel/logger',
              message: 'Server-only. Apps log through the browser SDK.',
            },
            {
              name: '@platform/kernel/providers',
              message: 'Server-only: provider instances and secrets live in the services.',
            },
            {
              name: '@platform/kernel/addresses',
              message: 'Server-only (node:net): address checks run where requests are sent.',
            },
          ],
        },
      ],
    },
  },
  {
    // Where classes are written: the apps and the UI packages.
    files: ['apps/**/*.{ts,tsx}', 'packages/{ui,site-ui}/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: `Literal[value=/${ARBITRARY_COLOUR}/]`, message: ARBITRARY_COLOUR_MESSAGE },
        {
          selector: `TemplateElement[value.raw=/${ARBITRARY_COLOUR}/]`,
          message: ARBITRARY_COLOUR_MESSAGE,
        },
      ],
    },
  },
  {
    files: ['apps/**', 'services/**', 'packages/**'],
    plugins: { boundaries },
    settings: {
      'import/resolver': {
        typescript: { alwaysTryTypes: true },
        node: true,
      },
      'boundaries/elements': ELEMENTS,
    },
    rules: {
      'boundaries/dependencies': ['error', { default: 'disallow', policies: POLICIES }],
      // Every workspace file must belong to a known element.
      'boundaries/no-unknown-files': 'error',
    },
  },
);
