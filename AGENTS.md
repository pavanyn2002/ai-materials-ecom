<!-- BEGIN:turborepo-agent-rules -->

# This is NOT the Turborepo you know

Turborepo configuration, task behavior, and CLI commands can vary between installed versions and may differ from your training data. Resolve the `turbo` package from this file's directory or relevant workspace; in monorepos, it may not be visible from the repository root. For example, run `node -p "require.resolve('turbo/package.json')"` from a workspace that depends on `turbo`.

Read `docs/README.md` inside that installed package first, then read the relevant pages from its `docs/` directory before changing Turborepo configuration or commands. Heed deprecation notices. These bundled docs match the installed package version and are available without network access.

This block is written and re-added by `turbo` before repository-scoped commands when an AI agent is detected. In the Turborepo source repository, its template is defined in `crates/turborepo-cli/src/cli/agent_guidance.rs`. Removing the managed block while updates are enabled means a later qualifying invocation will add it again. Set `"agentGuidance": false` in the root `turbo.json` or `turbo.jsonc` to opt out; this does not remove an existing block. Keep the block committed with your work to avoid an uncommitted change on the next agent invocation.
<!-- END:turborepo-agent-rules -->

# Rules for every coding agent

Read `README.md`, then `CONTRIBUTING.md` (conventions and the definition of done). Design notes
for every module are in `docs/design/`, decisions in `docs/adr/`, and the task history in
`PRODUCT_PLAN.md` and the `R*_IMPLEMENTATION_PLAN.md` files.

- **Configuration before code.** Express a business choice as configuration where the platform
  allows it (settings, register items, approval policies, withholding heads, rule packs,
  configuration packages). Write code only where configuration cannot express it.
- **Neutral by default.** Names, contacts and look come from the brand configuration; never write a
  brand name into code, copy or tests (`packages/brand-config/test/no-old-brand.test.ts` guards
  the placeholder's predecessors).
- **Contracts are generated.** After changing a route, run `pnpm contracts:generate`; never edit
  generated clients or OpenAPI files by hand.
- **Money is integer paise**; every statutory value is a registered setting with a default.
- **Checks before a change is done:** `pnpm lint`, `pnpm typecheck`, the tests you touched, and for
  routes `pnpm contracts:check` and `pnpm authz:coverage`.
- **This is the Materials product.** `PLATFORM_EDITION` defaults to `materials` (`packages/kernel/src/edition.ts`);
  the platform's other product, Projects, is not part of this code. Its tables stay, empty, and every
  migration runs (`docs/product/materials-tables.md`): drop a table only by a migration written and
  tested for it, never by hand. Links to the other product answer their "off" case
  (`docs/design/editions.md` §5).
