import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ZodApp } from './create-app';

/** Writes the app's OpenAPI document (used by each service's `openapi:export` script). */
export async function exportOpenApi(app: ZodApp, file: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(app.swagger(), null, 2)}\n`);
}
