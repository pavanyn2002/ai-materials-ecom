// Ops' home: the first module this person can use, or a note that their roles hold none.
// In the admin's look (TF-UI-40): the note in a white card on the console surface.
import { redirect } from 'next/navigation';
import { Page } from '../../components/ds';
import { Card, EmptyState } from '../../components/kit';
import { edition, requireStaff } from '../../lib/server';
import { modulesFor } from '../../modules';

/** Home is the first module this person can use. */
export default async function Home() {
  const [staff, { parts }] = await Promise.all([requireStaff(), edition()]);
  // The edition's modules only (editions.md §4.4).
  const [first] = modulesFor(staff.permissions, parts);
  if (first) redirect(first.href);
  return (
    <Page narrow>
      <Card>
        <EmptyState
          title="Nothing to show yet"
          body="Your roles do not include any Ops modules. Ask an admin to assign a role."
        />
      </Card>
    </Page>
  );
}
