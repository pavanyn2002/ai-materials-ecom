// The CMS calls this when content is published or unpublished (docs/design/content.md C4): each
// tag's cached CMS responses are dropped, so the next request renders the new content.
import { revalidateTag } from 'next/cache';
import { env } from '../../../lib/config';
import { handleRevalidate } from '../../../lib/revalidate';

export function POST(request: Request) {
  return handleRevalidate(request, env().WEB_REVALIDATE_SECRET, (tag) => revalidateTag(tag, 'max'));
}
