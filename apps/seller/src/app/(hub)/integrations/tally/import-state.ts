// What a stock summary import answers (docs/design/seller-api.md §6.4): the preview, then the
// same import with its results once applied.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';

export type TallyImportView =
  CoreApiPaths['/v1/orgs/{orgId}/tally/imports/{importId}']['get'] extends {
    responses: { 200: { content: { 'application/json': infer T } } };
  }
    ? T
    : never;

export interface ImportState {
  error: string | null;
  preview: TallyImportView | null;
}

export const NO_IMPORT: ImportState = { error: null, preview: null };
