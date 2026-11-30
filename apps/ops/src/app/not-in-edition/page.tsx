// A page of a module this deployment's edition leaves out (editions.md §4.4): the proxy serves it
// here, so it answers Ops' own not-found page, with its status.
import { notFound } from 'next/navigation';

export default function NotInEdition(): never {
  notFound();
}
