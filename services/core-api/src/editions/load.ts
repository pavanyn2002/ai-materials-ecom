// The products' builders, found by name (editions.md §4.2, E7): a cut product (FE-06) deletes the
// other product's modules, its builder and the links between the two (`both.ts`), and keeps its
// `-off` file, so nothing outside those files names them. Each builder is loaded once, at start;
// one that is absent leaves its product out, and an edition that needs it refuses to build
// (`productBuilder`). A builder that is there but fails to load stops the service at start.
import type { MaterialsBuilder, ProjectsBuilder, BothBuilder } from './links';

interface Loaded<T> {
  builder: T | undefined;
  /** Why the builder is absent: the import's error. */
  cause?: unknown;
}

/**
 * Whether an import failed only because the file is not there (a cut product), as Node, Vite (a
 * plain miss, or a pattern import with no file for that name) and an esbuild bundle each say it. Any other failure is a broken builder, never an absent one.
 */
export function isMissingFile(cause: unknown, file: string): boolean {
  if (!(cause instanceof Error)) return false;
  if ((cause as { code?: unknown }).code === 'ERR_MODULE_NOT_FOUND')
    return cause.message.includes(file);
  return (
    cause.message.includes(file) &&
    /not found|cannot find|failed to load|does not exist|no such file|unknown variable dynamic import/i.test(
      cause.message,
    )
  );
}

/** One builder by its file's name, beside this file (esbuild and Vite bundle the pattern). */
async function load<T>(name: string): Promise<Loaded<T>> {
  try {
    return { builder: (await import(`./${name}.ts`)) as T };
  } catch (cause) {
    // A builder that is there but fails to load stops the service at start, in every edition.
    if (!isMissingFile(cause, name)) throw cause;
    return { builder: undefined, cause };
  }
}

export const MATERIALS = await load<MaterialsBuilder>('materials');
export const PROJECTS = await load<ProjectsBuilder>('projects');
export const BOTH = await load<BothBuilder>('both');

/** A product's builder, which its edition needs: refused, with the reason, where it was cut. */
export function productBuilder<T>(product: 'materials' | 'projects', loaded: Loaded<T>): T {
  if (loaded.builder) return loaded.builder;
  throw new Error(`The ${product} product is not part of this build.`, { cause: loaded.cause });
}
