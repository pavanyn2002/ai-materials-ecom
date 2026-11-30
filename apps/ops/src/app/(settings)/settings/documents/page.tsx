// Document templates (adaptability.md §6.4, R3-30; config-console-screens.md): each document the
// release prints, whether it is statutory (locked blocks, two people), its variables' version and
// how many samples the preview prints, each opening its editor; and the templates already in the
// register. In the admin's look (TF-UI-40): the documents in a list card.
import type { Metadata } from 'next';
import Link from 'next/link';
import { CODE, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, EmptyState, TableScroll } from '../../../../components/kit';
import { DOCUMENT_TEMPLATE_KIND } from '../../../../lib/config-console';
import { requireCustomiseReader } from '../data';
import { Unavailable } from '../parts';
import { documentKinds } from './data';

export const metadata: Metadata = { title: 'Document templates' };

export default async function DocumentTemplates({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireCustomiseReader();
  const query = await searchParams;
  const { documents, failed } = await documentKinds(staff.token);
  if (failed) return <Unavailable title="Document templates" />;

  return (
    <Page>
      <OpsHead
        title="Document templates"
        lede="How invoices, credit notes, quotes and statements print. Each prints with the template shipped with this release until one of yours is in force. Write a template, check it against what activation refuses, open its printed sample, and save it; statutory documents and any state's template need a second person."
        counts={[{ key: 'documents', value: documents.length, label: 'documents' }]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <ListCard id="documents" title="Documents">
        {documents.length === 0 ? (
          <EmptyState title="No document kinds" body="This release prints none from templates." />
        ) : (
          <TableScroll label="Documents">
            <table>
              <caption>Documents</caption>
              <thead>
                <tr>
                  <th scope="col">Document</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Rules</th>
                  <th scope="col" data-align="end">
                    Variables
                  </th>
                </tr>
              </thead>
              <tbody>
                {documents.map((d) => (
                  <tr key={d.kind}>
                    <td>
                      <Link href={`/settings/documents/${d.kind}`} className={ROW_LINK}>
                        {d.label}
                      </Link>
                    </td>
                    <td>
                      <code className={CODE}>{d.kind}</code>
                    </td>
                    <td>
                      {d.statutory ? (
                        <Badge tone="warning">Statutory: locked blocks, two people</Badge>
                      ) : (
                        <Badge>One person</Badge>
                      )}
                    </td>
                    <td data-align="end">v{d.version}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      <p className="text-sm">
        <Link href={`/settings/customise/${DOCUMENT_TEMPLATE_KIND}`} className={ROW_LINK}>
          Templates in the register, with their revisions and drafts
        </Link>
      </p>
    </Page>
  );
}
