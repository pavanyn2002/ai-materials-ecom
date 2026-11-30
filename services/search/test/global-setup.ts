// One OpenSearch container for the whole run (a small heap: the machine is shared); every test
// file builds its own aliases in it, so files can run side by side.
import { startOpenSearch, type TestOpenSearch } from '@platform/testing';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    opensearchUrl: string;
  }
}

let opensearch: TestOpenSearch | undefined;

export async function setup(project: TestProject) {
  opensearch = await startOpenSearch({ heap: '256m' });
  project.provide('opensearchUrl', opensearch.url);
}

export async function teardown() {
  await opensearch?.stop();
}
