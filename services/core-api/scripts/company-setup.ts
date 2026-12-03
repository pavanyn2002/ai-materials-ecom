// `pnpm kit:apply --api` (FE-10, docs/design/company-kit.md §5.2): a company's setup sent to a
// running deployment through Ops' own routes, with one staff session. Nothing it sends is in force
// until a person says so: the configuration package is imported and its entries accepted as
// drafts, which a second person activates in Ops (`/settings/packages`); cities are created
// planned; service lines are created as the console creates them, offered only in a live city.
// Run again, it skips what is already there. I/O comes in as arguments so tests run it against
// the core-api harness.

export interface SetupCity {
  slug: string;
  name: string;
  stateCode: string;
  pincodePrefixes: string[];
  aliases?: string[] | undefined;
}

export interface SetupServiceLine {
  code: string;
  name: string;
  trade: string;
  sacCode: string;
  description?: string | undefined;
}

/** What `@platform/company-kit`'s `companySetup` makes from a checked kit. */
export interface CompanySetup {
  package: { manifest: { packageId: string }; items: readonly unknown[] } | null;
  cities: readonly SetupCity[];
  serviceLines: readonly SetupServiceLine[];
}

export interface SetupIo {
  fetch: (request: Request) => Promise<Response>;
  /** The core API's address, without a trailing slash. */
  api: string;
  /** A staff session's bearer token. */
  token: string;
}

interface ImportEntry {
  id: string;
  key: string;
  change: 'new' | 'unchanged' | 'changed' | 'conflict';
  problems: string[];
  reason: string | null;
  decision: 'accepted' | 'excluded' | null;
}

interface ImportView {
  id: string;
  entries: ImportEntry[];
}

export class SetupError extends Error {}

async function call<T>(io: SetupIo, method: string, path: string, body?: unknown): Promise<T> {
  const response = await io.fetch(
    new Request(`${io.api}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${io.token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  if (!response.ok) {
    // The platform's errors carry a code and a message, never a secret; anything else is named
    // by its status only.
    const answer = (await response.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    const said = answer?.error?.code
      ? `${answer.error.code}: ${answer.error.message ?? ''}`
      : `${response.status}`;
    throw new SetupError(`${method} ${path} answered ${said}`);
  }
  return (await response.json()) as T;
}

/**
 * An earlier kit import still waiting for its second person: the same file cannot be imported
 * twice while one is open, and a new one beside it would leave two to decide. The kit stops there.
 */
async function openKitImport(io: SetupIo, packageId: string): Promise<string | null> {
  const listed = await call<{ imports: { id: string; packageId: string; status: string }[] }>(
    io,
    'GET',
    '/admin/customise/packages',
  );
  return listed.imports.find((i) => i.packageId === packageId && i.status === 'open')?.id ?? null;
}

/** Imports the package and accepts every entry that can be; conflicts are left for a person. */
async function importPackage(io: SetupIo, pkg: NonNullable<CompanySetup['package']>) {
  const open = await openKitImport(io, pkg.manifest.packageId);
  if (open) {
    return [
      `configuration: the kit's import ${open} is still open; nothing new is sent`,
      `  a second person activates or discards it in Ops first: /settings/packages/${open}`,
    ];
  }
  const view = await call<ImportView>(io, 'POST', '/admin/customise/packages', {
    content: JSON.stringify(pkg),
  });
  const lines: string[] = [];
  let accepted = 0;
  for (const entry of view.entries) {
    if (entry.change === 'unchanged') continue;
    if (entry.problems.length > 0) {
      lines.push(`  ${entry.key}: not accepted: ${entry.problems.join('; ')}`);
    } else if (entry.change === 'conflict') {
      lines.push(
        `  ${entry.key}: changed here since; a person decides in Ops (${entry.reason ?? ''})`,
      );
    } else {
      await call(io, 'POST', `/admin/customise/packages/${view.id}/entries/${entry.id}/accept`, {});
      accepted += 1;
    }
  }
  const unchanged = view.entries.filter((e) => e.change === 'unchanged').length;
  return [
    `configuration: import ${view.id}: ${accepted} accepted as drafts, ${unchanged} already in force`,
    ...lines,
    accepted > 0
      ? `  a second person activates it in Ops: /settings/packages/${view.id}`
      : '  nothing to activate',
  ];
}

async function createCities(io: SetupIo, cities: readonly SetupCity[]) {
  const there = await call<{ cities: { city: { slug: string } }[] }>(io, 'GET', '/admin/cities');
  const known = new Set(there.cities.map((c) => c.city.slug));
  const made: string[] = [];
  for (const city of cities.filter((c) => !known.has(c.slug))) {
    await call(io, 'POST', '/admin/cities', city);
    made.push(city.slug);
  }
  return [
    `cities: ${made.length} created as planned${made.length ? ` (${made.join(', ')})` : ''}, ${cities.length - made.length} already there`,
    ...(made.length
      ? ['  launch each in Ops (/admin/cities) once the legal identity is in force']
      : []),
  ];
}

async function createServiceLines(io: SetupIo, lines: readonly SetupServiceLine[]) {
  if (lines.length === 0) return [];
  const there = await call<{ services: { code: string }[] }>(
    io,
    'GET',
    '/admin/catalogue/services',
  );
  const known = new Set(there.services.map((s) => s.code));
  const made: string[] = [];
  for (const line of lines.filter((l) => !known.has(l.code))) {
    await call(io, 'POST', '/admin/catalogue/services', line);
    made.push(line.code);
  }
  return [`service lines: ${made.length} created, ${lines.length - made.length} already there`];
}

/** Sends the setup; resolves to the lines `kit:apply` prints. Stops at the first refusal. */
export async function applyCompanySetup(setup: CompanySetup, io: SetupIo): Promise<string[]> {
  return [
    ...(setup.package ? await importPackage(io, setup.package) : ['configuration: nothing set']),
    ...(await createCities(io, setup.cities)),
    ...(await createServiceLines(io, setup.serviceLines)),
  ];
}
