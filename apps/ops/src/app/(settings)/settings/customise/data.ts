// The Customise console's reads (adaptability.md §3): the kinds this release declares, once per
// request, since every page names them. Reads never throw: an outage comes back as `failed`.
import 'server-only';
import { cache } from 'react';
import type { ItemKind } from '../../../../lib/customise';
import { coreApi } from '../../../../lib/server';

export const itemKinds = cache(
  async (token: string): Promise<{ kinds: ItemKind[]; failed: boolean }> => {
    try {
      const { data } = await coreApi(token).GET('/admin/customise/kinds');
      return { kinds: data?.kinds ?? [], failed: !data };
    } catch {
      return { kinds: [], failed: true };
    }
  },
);
