# Set up for a new company

Everything a company changes to run the platform as its own is in one folder, `company-kit/`. This
page walks through filling it in, checking it and applying it. The design and its decisions are in
[company-kit.md](../../design/company-kit.md).

You need the repository checked out and installed (`pnpm install`), and for the last step a running
deployment and two staff accounts in Ops: one to send, one to activate.

## 1. Fill in the kit

| File | What to put in it |
|---|---|
| `company-kit/brand.json` | Product and app names, tagline and description; the **legal identity** (entity name, GSTIN, PAN, CIN, registered address); e-mail senders; support phone; the grievance officer; each environment's domains; the colours, fonts and shape |
| `company-kit/logos/` | Up to six images under fixed names: the slots and their sizes are in `company-kit/logos/README.md` |
| `company-kit/configuration.json` | Settings to change from the defaults: feature switches (`<module>.<feature>.enabled`) and other choices, as `{ "settings": { "key": value } }`. The keys and their meaning are in Ops Settings and [configuration.md](configuration.md#settings) |
| `company-kit/company.json` | The cities to start in (slug, name, two-digit GST state code, PIN-code prefixes) and, in Projects and Combined, the service lines offered (code, name, trade, SAC) |
| `company-kit/providers.env` | `PLATFORM_MODE` (`saas` or `company`), `PLATFORM_EDITION`, and the provider each service starts with |

Some rules worth knowing before you start:

- The legal identity is printed on every invoice. The GSTIN must be real (its check character is
  checked) and the PAN must be the one inside it.
- Colours must keep text readable (WCAG AA); a colour that fails names the setting and why.
- `providers.env` names providers only. Keys and passwords go to the secret store by name
  ([integrations.md](integrations.md)), never into the kit.
- A city outside the GSTIN's state can be added, but launching it needs a GST registration there.

## 2. Check it

```sh
pnpm kit:check
```

Every file is checked. Errors stop the next step; warnings do not. As shipped, the kit holds the
placeholder brand, so the check passes with warnings for each placeholder value, each empty logo
slot and each stand-in provider.

Before a production deployment, check it as production:

```sh
pnpm kit:check --production
```

Now placeholders, empty logo slots and stand-in providers are errors. Where this release ships no
real adapter for a kind (text messages, WhatsApp, identity checks and GSTIN lookups), the finding
says so: add one with the [adapter starter](../../../packages/company-kit/adapter-starter/README.md)
first.

## 3. Apply it to the code

```sh
pnpm kit:apply --dry-run    # lists the files it would write
pnpm kit:apply
```

This writes `packages/brand-config/src/brand.config.ts` from `brand.json`, copies the logos into
`packages/brand-config/assets/` and each app's `public/` folder, and rebuilds the design tokens.
Commit the result: the next build carries the company's names, legal identity, colours and icons,
and they are the starting values of the `brand.*` settings, so nothing needs activating for them.

## 4. Apply it to a running deployment

Deploy the build with the environment from `providers.env`. Then, with a staff session that can
manage configuration, cities and the catalogue:

```sh
KIT_TOKEN=<staff session token> pnpm kit:apply --api https://api.<your domain>
```

It prints what it did:

```
configuration: import cpi_…: 3 accepted as drafts, 0 already in force
  a second person activates it in Ops: /settings/packages/cpi_…
cities: 1 created as planned (bengaluru), 0 already there
  launch each in Ops (/admin/cities) once the legal identity is in force
```

Nothing it sent is in force yet:

1. **A second person** opens the import in Ops (**Settings → Configuration packages**), reviews each change and
   activates it. The person who sent it cannot.
2. **Each city** is planned. Launch it in Ops (**Admin → Cities**) when you are ready to serve it.
3. **Service lines** are offered as soon as a city is live.

A setting the release does not know, or one changed in Ops since, is listed instead of accepted;
decide it in Ops. Running the command again skips what is already in force or already there, and
sends nothing while the previous import is still waiting for its second person.

## After the kit

- **Providers:** create each real provider's instance in Ops (**Settings → Providers**) with its
  secret's name, test it, and have a second person activate it ([integrations.md](integrations.md)).
- **Rule packs:** upload the current financial year's statutory pack
  ([configuration.md](configuration.md#rule-packs)).
- **Languages:** add and review translation packs ([configuration.md](configuration.md#languages)).
- **Later changes** to names, colours or the legal identity are made in Ops Settings; to keep the
  next build in step, change `brand.json` too and apply it.
