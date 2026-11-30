// A page that does not exist, or one the staff member's roles do not include. In the admin's
// look (TF-UI-40): the sign-in page's centred card on the console surface.
import Link from 'next/link';
import { EmptyState, opsCta } from '../components/ds';

export default function NotFound() {
  return (
    <main
      data-ds
      className="grid min-h-dvh grid-cols-1 place-items-center bg-page px-4 py-10 text-ink"
    >
      <div className="w-full max-w-md">
        <EmptyState
          level={1}
          title="Not here"
          action={
            <Link href="/" className={opsCta('outline')}>
              Back to Ops
            </Link>
          }
        >
          This page does not exist, or your roles do not include it.
        </EmptyState>
      </div>
    </main>
  );
}
