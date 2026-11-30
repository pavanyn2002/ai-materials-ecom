// The document kinds the release prints (adaptability.md §6.4, R3-30): each with its variables,
// blocks, lists and partials (locked ones marked) and its shipped template, once per request.
// Reads never throw: an outage comes back as `failed`.
import 'server-only';
import { cache } from 'react';
import { coreApi } from '../../../../lib/server';
import { attempt } from '../data';

export const documentKinds = cache(async (token: string) => {
  const read = await attempt(() => coreApi(token).GET('/admin/customise/documents'));
  return { documents: read.data?.documents ?? [], failed: !read.data };
});

export type DocumentKindView = Awaited<ReturnType<typeof documentKinds>>['documents'][number];
