# Company setup kit

Everything a company changes to run the platform as its own, in one folder. Fill it in, check it,
apply it. The steps, with screenshots of what to do next in Ops, are in
[Set up for a new company](../docs/guide/technical/new-company.md); the design is
[company-kit.md](../docs/design/company-kit.md).

| File | What it holds | Where it ends up |
|---|---|---|
| `brand.json` | Product and app names, tagline, legal identity, senders, support line, grievance officer, domains, colours, fonts | `packages/brand-config/src/brand.config.ts`: the build's brand and the `brand.*` settings' defaults |
| `logos/` | Six image slots ([logos/README.md](logos/README.md)) | `packages/brand-config/assets/` and each app's `public/` |
| `configuration.json` | Settings: feature switches and other choices, `{ "settings": { "<key>": value } }` | A configuration package imported as drafts; a second person activates it in Ops |
| `company.json` | The cities to start in and the service lines offered | Created in Ops: cities as planned, service lines as offered |
| `providers.env` | `PLATFORM_MODE`, `PLATFORM_EDITION` and the provider each service starts with | The deployment's environment (names only, never credentials) |

```sh
pnpm kit:check                    # every file; warnings for placeholders and stand-ins
pnpm kit:check --production       # the same, with placeholders and stand-ins as errors
pnpm kit:apply --dry-run          # what would be written and sent
pnpm kit:apply                    # writes the brand and logos, rebuilds the design tokens
KIT_TOKEN=… pnpm kit:apply --api https://api.<your domain>   # also imports the configuration
                                                             # and creates the cities and service lines
```

As shipped, the kit holds the placeholder brand: `pnpm kit:check` passes with warnings, and
`--production` fails until the legal identity, domains, logos and providers are the company's own.

Nothing `kit:apply` sends is in force until a person says so: the configuration waits for a second
person to activate it, a city stays planned until it is launched (which needs the legal identity in
force for its state), and the legal identity is printed only from the brand the build carries.

To add a provider the release does not ship (an SMS gateway, a KYC service), start from the
[adapter starter](../packages/company-kit/adapter-starter/README.md).
