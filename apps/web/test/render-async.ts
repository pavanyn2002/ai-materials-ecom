// Renders a tree that holds async server components (the site's header and footer read the brand in
// force, R2-75) to static HTML, as renderToStaticMarkup does for synchronous ones.
import type { ReactNode } from 'react';
import { prerender } from 'react-dom/static';

export async function renderAsync(node: ReactNode): Promise<string> {
  const { prelude } = await prerender(node);
  // Text-node separators only; the markup is otherwise what renderToStaticMarkup gives.
  return (await new Response(prelude).text()).replace(/<!-- -->/g, '');
}
