// A page of a product this deployment leaves out (editions.md §4.4): the proxy serves it here, so
// it answers the site's own not-found page, with its status, in the reader's language.
import { notFound } from 'next/navigation';
import { getLocale } from '../../i18n/server';

export default async function NotInEdition(): Promise<never> {
  // As every page, the language first (i18n.md §8); the not-found page says it in that language.
  await getLocale();
  notFound();
}
