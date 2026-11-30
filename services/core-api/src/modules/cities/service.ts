// The city registry (docs/design/cities.md): cities with their state, service area and launch
// status; the platform's GST registration in each city's state (read from the settings register,
// C5); which city a place is in (C3); and whether work may be booked there (C4).
import { CityChangedV1 } from '@platform/contracts';
import { writeAudit } from '@platform/db-kit';
import { AppError, type Clock } from '@platform/kernel';
import { enqueueEvent, type Db, type Tx } from '@platform/outbox';
import { asc, eq, sql } from 'drizzle-orm';
import { cityKey } from '@platform/contracts/cities';
import { gstStates } from '../pricing';
import { brandSetting, type SettingsReader } from '../settings';
import {
  CITY_MACHINE,
  cityOfPlace,
  cityProblems,
  isRegistrationFor,
  overlapping,
  takesWork,
  type CityStatus,
  type Place,
} from './rules';
import { cities, type City } from './schema';
import { CITY_MAX_PINCODE_PREFIXES } from './settings';

export interface CityActor {
  type: 'staff' | 'system';
  id: string;
  requestId?: string | undefined;
}

/** What the readiness view reads elsewhere (§6), wired in app.ts; none in tools and some tests. */
export interface CityPorts {
  /** Whether an active platform rate card is set for the city by name (pricing). */
  hasPlatformRateCard(cityName: string): Promise<boolean>;
  /** How many active packages are offered in the city, priced from its rates (catalogue K3). */
  packagesOffered(cityName: string): Promise<number>;
}

/**
 * {Brand}'s registration in a state (C5): its GSTIN and that place of business's address. The
 * address is null when the state's GSTIN is set but its own address is not (M1): the head
 * office's never stands in for another state's, so the city cannot launch and Payments issues
 * nothing from it.
 */
export interface Registration {
  gstin: string;
  address: string | null;
}

export interface NewCity {
  slug: string;
  name: string;
  stateCode: string;
  pincodePrefixes: string[];
  aliases?: string[] | undefined;
}

const invalid = (problems: string[]) =>
  new AppError('VALIDATION_FAILED', 422, problems.join('; '), { problems });
const missing = () => new AppError('NOT_FOUND', 404, 'No such city.');
const stale = () =>
  new AppError('VERSION_CONFLICT', 409, 'The city changed since you opened it; reload and retry.');

export function createCities(deps: {
  db: Db;
  clock: Clock;
  settings: SettingsReader;
  ports?: CityPorts | undefined;
}) {
  const { db, clock, settings } = deps;

  /** Adding and changing cities go one at a time, so two never claim one name or PIN prefix. */
  const lock = (tx: Tx) =>
    tx.execute(sql`select pg_advisory_xact_lock(hashtext('core_api.cities'))`);

  const all = (exec: Db | Tx = db): Promise<City[]> =>
    exec.select().from(cities).orderBy(asc(cities.name));

  async function one(exec: Db | Tx, slug: string, forUpdate = false): Promise<City> {
    const query = exec.select().from(cities).where(eq(cities.slug, slug));
    const [row] = forUpdate ? await query.for('update') : await query;
    if (!row) throw missing();
    return row;
  }

  /**
   * C5: the registration in force in a state at `at`; null when only the head office's is. In
   * the head office's own state the default values are that state's; elsewhere the GSTIN and the
   * address must each be the state's own row (M1).
   */
  function registration(stateCode: string, at = clock.now()): Registration | null {
    const scope = `state:${stateCode}`;
    const gstinKey = brandSetting('brand.legal.gstin');
    const addressKey = brandSetting('brand.legal.address');
    const gstin = settings.ref(gstinKey, at, scope);
    if (!isRegistrationFor(stateCode, gstin.value)) return null;
    const headOffice = gstin.rowId === settings.ref(gstinKey, at).rowId;
    const address = settings.ref(addressKey, at, scope);
    const ownAddress = headOffice || address.rowId !== settings.ref(addressKey, at).rowId;
    return { gstin: gstin.value, address: ownAddress ? String(address.value) : null };
  }

  /** The names and other spellings of a city, compared as places compare them. */
  const spellings = (c: { name: string; aliases?: readonly string[] | undefined }) =>
    [c.name, ...(c.aliases ?? [])].map(cityKey);

  /** The others' names and prefixes are not this city's (C3). */
  function assertDistinct(city: NewCity | City, others: readonly City[]) {
    const problems: string[] = [];
    const taken = new Set(others.flatMap(spellings));
    const mine = spellings(city);
    if (mine.some((n) => taken.has(n)))
      problems.push('name: another city has this name or spelling');
    if (new Set(mine).size !== mine.length) problems.push('aliases: a spelling is listed twice');
    const clash = overlapping(
      city.pincodePrefixes,
      others.flatMap((o) => o.pincodePrefixes),
    );
    if (clash.length > 0)
      problems.push(`pincodePrefixes: ${clash.join(', ')} overlap another city's service area`);
    if (problems.length > 0) throw invalid(problems);
  }

  async function record(
    tx: Tx,
    city: City,
    change: 'created' | 'updated' | 'launched' | 'paused' | 'resumed',
    actor: CityActor,
    before: Partial<City> | undefined,
  ) {
    const request = actor.requestId ? { requestId: actor.requestId } : {};
    await writeAudit(
      tx,
      {
        actor: { type: actor.type, id: actor.id },
        action: `city.${change}`,
        aggregate: { type: 'city', id: city.slug },
        ...(before ? { before } : {}),
        after: {
          name: city.name,
          stateCode: city.stateCode,
          status: city.status,
          pincodePrefixes: city.pincodePrefixes,
          aliases: city.aliases,
          version: city.version,
        },
        ...request,
      },
      clock,
    );
    await enqueueEvent(
      tx,
      CityChangedV1,
      {
        data: {
          slug: city.slug,
          stateCode: city.stateCode,
          status: city.status,
          change,
          version: city.version,
        },
        producer: 'core-api',
        ...request,
      },
      clock,
    );
  }

  return {
    list: () => all(),

    get: (slug: string) => one(db, slug),

    registration,

    /** §4.2: each city with its registration and what it is priced with (C8). */
    async readiness() {
      const rows = await all();
      return Promise.all(
        rows.map(async (city) => ({
          city,
          registration: registration(city.stateCode),
          rateCard: deps.ports ? await deps.ports.hasPlatformRateCard(city.name) : null,
          packages: deps.ports ? await deps.ports.packagesOffered(city.name) : null,
        })),
      );
    },

    /** §3: a new city starts planned (coming soon). */
    async create(input: NewCity, actor: CityActor): Promise<City> {
      const problems = cityProblems(
        input,
        gstStates(settings),
        settings.at(CITY_MAX_PINCODE_PREFIXES),
      );
      if (problems.length > 0) throw invalid(problems);
      const now = clock.now();
      return db.transaction(async (tx) => {
        await lock(tx);
        const others = await all(tx);
        if (others.some((o) => o.slug === input.slug))
          throw new AppError('CITY_EXISTS', 409, 'A city with this slug exists.');
        assertDistinct(input, others);
        const [row] = await tx
          .insert(cities)
          .values({
            slug: input.slug,
            name: input.name,
            stateCode: input.stateCode,
            status: 'planned',
            pincodePrefixes: [...new Set(input.pincodePrefixes)].sort(),
            aliases: input.aliases ?? [],
            version: 1,
            createdBy: actor.id,
            createdAt: now,
            updatedAt: now,
          })
          .returning();
        await record(tx, row!, 'created', actor, undefined);
        return row!;
      });
    },

    /** A city's name or service area; its slug and state are fixed (§2). */
    async update(
      slug: string,
      input: {
        name?: string | undefined;
        pincodePrefixes?: string[] | undefined;
        aliases?: string[] | undefined;
        version: number;
      },
      actor: CityActor,
    ): Promise<City> {
      const problems = cityProblems(
        {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.pincodePrefixes !== undefined
            ? { pincodePrefixes: input.pincodePrefixes }
            : {}),
          ...(input.aliases !== undefined ? { aliases: input.aliases } : {}),
        },
        gstStates(settings),
        settings.at(CITY_MAX_PINCODE_PREFIXES),
      );
      if (problems.length > 0) throw invalid(problems);
      return db.transaction(async (tx) => {
        await lock(tx);
        const city = await one(tx, slug, true);
        if (city.version !== input.version) throw stale();
        const next = {
          ...city,
          name: input.name ?? city.name,
          pincodePrefixes:
            input.pincodePrefixes !== undefined
              ? [...new Set(input.pincodePrefixes)].sort()
              : city.pincodePrefixes,
          aliases: input.aliases ?? city.aliases,
        };
        assertDistinct(
          next,
          (await all(tx)).filter((o) => o.slug !== slug),
        );
        const [row] = await tx
          .update(cities)
          .set({
            name: next.name,
            pincodePrefixes: next.pincodePrefixes,
            aliases: next.aliases,
            version: city.version + 1,
            updatedAt: clock.now(),
          })
          .where(eq(cities.slug, slug))
          .returning();
        await record(tx, row!, 'updated', actor, {
          name: city.name,
          pincodePrefixes: city.pincodePrefixes,
          aliases: city.aliases,
        });
        return row!;
      });
    },

    /**
     * §3: launch, pause or resume. Going live needs the platform's own GST registration in the
     * city's state in force now (C5), so no invoice for work there is issued from another state's.
     */
    async move(slug: string, to: CityStatus, version: number, actor: CityActor): Promise<City> {
      return db.transaction(async (tx) => {
        const city = await one(tx, slug, true);
        if (city.version !== version) throw stale();
        CITY_MACHINE.assert(city.status, to);
        const registered = to === 'live' ? registration(city.stateCode) : null;
        if (to === 'live' && !registered?.address) {
          throw new AppError(
            'CITY_NOT_REGISTERED',
            422,
            `Register the platform's GSTIN and its place of business for state ${city.stateCode} (Settings › Brand › Legal entity, scope state:${city.stateCode}) before launching ${city.name}.`,
            { stateCode: city.stateCode, missing: registered ? 'address' : 'gstin' },
          );
        }
        const now = clock.now();
        const [row] = await tx
          .update(cities)
          .set({
            status: to,
            version: city.version + 1,
            updatedAt: now,
            ...(to === 'live' ? { launchedAt: now } : {}),
          })
          .where(eq(cities.slug, slug))
          .returning();
        const change =
          to === 'paused' ? 'paused' : city.status === 'paused' ? 'resumed' : 'launched';
        await record(tx, row!, change, actor, { status: city.status });
        return row!;
      });
    },

    /** C3: the city a place is in, or null. */
    async cityOf(place: { city: string; pincode: string | null }): Promise<City | null> {
      return cityOfPlace(await all(), place);
    },

    /**
     * C4: refuses new work at a place in a city that is not live (planned or paused); a place in
     * no registry city is left to the existing rules (§9 Q2).
     */
    async assertTakesWork(place: Place): Promise<void> {
      const city = cityOfPlace(await all(), place);
      if (takesWork(city)) return;
      throw new AppError(
        'CITY_NOT_LIVE',
        422,
        city!.status === 'planned'
          ? `We do not work in ${city!.name} yet.`
          : `We are not taking new work in ${city!.name} for now.`,
        { city: city!.slug, status: city!.status },
      );
    },
  };
}

export type Cities = ReturnType<typeof createCities>;
