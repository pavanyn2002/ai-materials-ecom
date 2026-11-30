// One document's template editor (adaptability.md §6.4, R3-30; config-console-screens.md): what
// the template may use (values, optional blocks, lists and the code's partials, locked ones
// marked), then the editor, starting from the template printed today. In the admin's record
// look (TF-UI-31): the editor in the main column, the variables beside it.
import { LOCALES, LOCALE_NAMES } from '@platform/contracts/locales';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CODE,
  HINT,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
  SUB_TITLE,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Card } from '../../../../../components/kit';
import { DOCUMENT_KIND } from '../../../../../lib/config-console';
import { can } from '../../../../../lib/server';
import { requireCustomiseReader } from '../../data';
import { Unavailable } from '../../parts';
import { documentKinds, type DocumentKindView } from '../data';
import { TemplateEditor } from './editor';

export const metadata: Metadata = { title: 'Document template' };

type Level = DocumentKindView['variables'];

const names = (list: readonly string[], wrap: (n: string) => string) =>
  list.length === 0 ? 'None' : list.map(wrap).join(', ');

function LevelFacts({ title, level }: { title: string; level: Omit<Level, 'lists'> }) {
  return (
    <section className="flex min-w-0 flex-col gap-1 text-sm">
      <h3 className={SUB_TITLE}>{title}</h3>
      <p className="break-words">
        <span className={HINT}>Values: </span>
        <code className={CODE}>{names(level.scalars, (n) => `{{${n}}}`)}</code>
      </p>
      <p className="break-words">
        <span className={HINT}>Optional blocks: </span>
        <code className={CODE}>{names(level.blocks, (n) => `{{#if ${n}}}`)}</code>
      </p>
      {level.partials.length > 0 && (
        <ul className="flex flex-col gap-1">
          {level.partials.map((p) => (
            <li key={p.name} className="flex flex-wrap items-center gap-2">
              <code className={CODE}>{`{{> ${p.name}}}`}</code>
              {p.locked && <Badge tone="warning">Locked: must print</Badge>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function DocumentTemplate({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireCustomiseReader();
  const { kind } = await params;
  if (!DOCUMENT_KIND.test(kind)) notFound();
  const query = await searchParams;
  const { documents, failed } = await documentKinds(staff.token);
  if (failed) return <Unavailable title="Document template" />;
  const document = documents.find((d) => d.kind === kind);
  if (!document) notFound();
  const languages = LOCALES.map((code) => ({ code, name: LOCALE_NAMES[code] }));

  return (
    <Page>
      <OpsHead
        back={{ href: '/settings/documents', label: 'Document templates' }}
        title={document.label}
        eyebrow={
          document.statutory ? <Badge tone="warning">Statutory: two people</Badge> : undefined
        }
        lede={`Variables v${document.version}. The check prints ${document.samples} sample ${
          document.samples === 1 ? 'document' : 'documents'
        } with every optional block both ways.`}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      <div className={RECORD_LAYOUT}>
        <div className={RECORD_COLUMN}>
          <Card title="Template">
            <TemplateEditor
              documentKind={document.kind}
              variableSet={document.version}
              shipped={document.shipped}
              languages={languages}
              canSave={can(staff, 'customise:manage')}
            />
          </Card>
        </div>
        <div className={RECORD_COLUMN}>
          <Card title="What it may use">
            <LevelFacts title="The document" level={document.variables} />
            {document.variables.lists.map((list) => (
              <LevelFacts key={list.path} title={`Each of {{#each ${list.path}}}`} level={list} />
            ))}
          </Card>
        </div>
      </div>
    </Page>
  );
}
