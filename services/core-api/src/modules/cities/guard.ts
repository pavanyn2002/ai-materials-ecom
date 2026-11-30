// Staff scoped to cities (docs/design/cities.md C7), on the authorization path: Identity puts the
// cities on the staff principal (`@platform/authz` `cityScopeOf`); this guard refuses a scoped
// person one piece of work in another city (404, as if it did not exist), and gives the queues a
// SQL condition so their lists hold only the person's cities. Never filtered in the apps alone.
import { cityScopeOf } from '@platform/authz';
import { AppError } from '@platform/kernel';
import { and, inArray, like, not, or, sql, type Column, type SQL } from 'drizzle-orm';
import type { FastifyRequest } from '@platform/http';
import { cityOfPlace, type Place } from './rules';
import type { City } from './schema';

/** A queue's condition on its own city and PIN code columns: rows in the person's cities. */
export type PlaceFilter = (city: Column, pincode: Column) => SQL;

/** Each scoped staff request's condition (C7), set by the guard before the handler runs. */
const filters = new WeakMap<object, PlaceFilter>();

/** The queue's condition for this request, if the caller is scoped to cities. */
export const placeFilterOf = (request: FastifyRequest): PlaceFilter | undefined =>
  filters.get(request);

/** Whether a place is in the caller's cities; for lists built in code rather than in SQL. */
export type PlaceAllowed = (place: { city: string; pincode: string | null }) => boolean;

const allowed = new WeakMap<object, PlaceAllowed>();

/** The caller's place test, if scoped to cities; undefined: every place is theirs. */
export const placeAllowedOf = (request: FastifyRequest): PlaceAllowed | undefined =>
  allowed.get(request);

/** One kind of work Ops act on by id: its routes' path prefix and where the work is. */
export interface GuardedWork {
  /** The route pattern up to and including the id, e.g. `/admin/quick-jobs/:id`. */
  route: string;
  /** The path parameter naming the work. */
  param: string;
  /**
   * The work's place; null when there is no such work (the route answers 404 itself). The
   * route's other path parameters come too, for a route naming the kind of its work.
   */
  place(id: string, params: Readonly<Record<string, unknown>>): Promise<Place | null>;
  /** The owning route's own not-found message, so the guard's 404 reads the same. */
  notFound: string;
}

/** A city's name and its other spellings (M2), as `cityKey` compares them. */
const namesOf = (c: Pick<City, 'name' | 'aliases'>) =>
  [c.name, ...c.aliases].map((n) => n.trim().replace(/\s+/g, ' ').toLowerCase());

/** `lower`, trimmed and single-spaced: the comparison of `cityKey` in SQL. */
const nameKey = (column: Column) => sql`lower(regexp_replace(btrim(${column}), '\\s+', ' ', 'g'))`;

/**
 * C7: the condition "in one of these cities" as C3 places work: a PIN code in a scoped city's
 * service area, or a scoped city's name where no city's service area holds the PIN code.
 */
export function placeCondition(all: readonly City[], scope: readonly string[]): PlaceFilter {
  const mine = all.filter((c) => scope.includes(c.slug));
  return (city, pincode) => {
    if (mine.length === 0) return sql`false`;
    const inArea = (cities: readonly City[]) =>
      or(...cities.flatMap((c) => c.pincodePrefixes.map((p) => like(pincode, `${p}%`))));
    const byName = and(
      inArray(nameKey(city), mine.flatMap(namesOf)),
      ...(all.some((c) => c.pincodePrefixes.length > 0) ? [not(inArea(all)!)] : []),
    );
    return or(inArea(mine), byName) ?? sql`false`;
  };
}

export function createCityGuard(deps: {
  cities: () => Promise<City[]>;
  work: readonly GuardedWork[];
}) {
  const routeOf = (url: string | undefined) =>
    url ? deps.work.find((w) => url === w.route || url.startsWith(`${w.route}/`)) : undefined;

  return {
    /**
     * For each request: nothing for callers without a scope; for a scoped staff member, the
     * queues' condition, and a 404 on work by id in a city outside the scope.
     */
    async check(request: FastifyRequest): Promise<void> {
      const scope = cityScopeOf(request.principal);
      if (scope === null) return;
      const all = await deps.cities();
      filters.set(request, placeCondition(all, scope));
      allowed.set(request, (place) => {
        const city = cityOfPlace(all, place);
        return city !== null && scope.includes(city.slug);
      });
      const work = routeOf(request.routeOptions.url);
      if (!work) return;
      const params = (request.params ?? {}) as Record<string, unknown>;
      const id = params[work.param];
      if (typeof id !== 'string') return;
      const place = await work.place(id, params);
      if (!place) return;
      const city = cityOfPlace(all, place);
      if (!city || !scope.includes(city.slug)) {
        // The same answer as the route's own for work that does not exist (C7).
        throw new AppError('NOT_FOUND', 404, work.notFound);
      }
    },
  };
}

export type CityGuard = ReturnType<typeof createCityGuard>;
