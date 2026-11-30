// The module bag (R3-41, owner's option A): every module's wiring adds its services to one object
// in the root's order, and reaches the others through it. Reading a module before it is built
// throws, so a wiring that needs a module at build time must come after it in the root's list;
// a module read later, when a request or job calls it, may come anywhere.
import type { CoreApiDeps, CoreModules } from './app';

/** What a module's wiring is given: core-api's dependencies and the bag of modules. */
export interface Wiring {
  deps: CoreApiDeps;
  m: CoreModules;
}

/** The bag's type from the root's list of wirings: what each of them adds, together. */
export type BagOf<T extends readonly ((w: Wiring) => object)[]> = AllOf<ReturnType<T[number]>>;

type AllOf<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void
  ? I
  : never;

/** An empty bag that refuses to hand out a module before it is built. */
export function moduleBag(): { built: Partial<CoreModules>; m: CoreModules } {
  const built: Partial<CoreModules> = {};
  const m = new Proxy(built, {
    get(target, key) {
      if (typeof key === 'string' && !(key in target)) {
        throw new Error(`Module "${key}" was read before it was built: order the root's list.`);
      }
      return Reflect.get(target, key);
    },
  }) as CoreModules;
  return { built, m };
}

/**
 * A port read when called, not when wired: for a module built before the one that gives it, as
 * the shared modules read each product's readers (editions.md §4.2).
 */
export function later<T extends object>(get: () => T): T {
  return new Proxy({} as T, { get: (_target, key) => Reflect.get(get(), key) });
}
