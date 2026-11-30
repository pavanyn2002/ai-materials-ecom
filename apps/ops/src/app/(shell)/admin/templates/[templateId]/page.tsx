// One platform template (templates.md §3): its draft editor and a rendered preview in the main
// column, its facts, publishing and versions beside them. A long editor, so a page of its own, in
// The admin's record look (TF-UI-31).
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import {
  CODE,
  Facts,
  OpsHead,
  Page,
  RECORD_COLUMN,
  RECORD_LAYOUT,
} from '../../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../../components/flash';
import { Badge, Button, Card, TableScroll } from '../../../../../components/kit';
import { errorCode } from '../../../../../lib/messages';
import { moment } from '../../../../../lib/orders';
import { can, coreApi, requireStaff } from '../../../../../lib/server';
import { pretty, TEMPLATE_ID } from '../../../../../lib/templates';
import { publishTemplate, setTemplateAdvanced, unpublishTemplate } from './actions';
import { DraftEditor, JsonFigure, PreviewPanel } from './editor';

export const metadata: Metadata = { title: 'Platform template' };

export default async function TemplatePage({
  params,
  searchParams,
}: {
  params: Promise<{ templateId: string }>;
  searchParams: SearchParams;
}) {
  const staff = await requireStaff();
  if (!can(staff, 'templates:read')) notFound();
  const { templateId } = await params;
  if (!TEMPLATE_ID.test(templateId)) notFound();
  const query = await searchParams;
  const res = await coreApi(staff.token).GET('/v1/platform/templates/{templateId}', {
    params: { path: { templateId } },
  });
  if (res.error?.error.code === 'NOT_FOUND') notFound();
  const template = res.data;
  const latest = template?.latest;
  const isDraft = latest?.status === 'draft';
  const canPublish = can(staff, 'templates:publish');
  const previewVersions = template
    ? [
        {
          value: String(template.latestVersion),
          label: `Version ${template.latestVersion}${isDraft ? ' (draft)' : ''}`,
        },
        ...(template.publishedVersion !== null &&
        template.publishedVersion !== template.latestVersion
          ? [
              {
                value: String(template.publishedVersion),
                label: `Version ${template.publishedVersion} (published)`,
              },
            ]
          : []),
      ]
    : [];

  return (
    <Page>
      <OpsHead
        back={{ href: '/admin/templates', label: 'Platform templates' }}
        title={template?.name ?? 'Template'}
        eyebrow={
          template ? (
            <Badge tone={template.publishedVersion === null ? 'warning' : 'success'}>
              {template.publishedVersion === null
                ? 'Not published'
                : `Version ${template.publishedVersion} published`}
            </Badge>
          ) : undefined
        }
        lede={template?.description || undefined}
      />
      <Flash
        notice={one(query.notice)}
        error={one(query.error) ?? (res.error ? errorCode(res.error) : undefined)}
      />
      {template && latest && (
        <div className={RECORD_LAYOUT}>
          <div className={RECORD_COLUMN}>
            <Card
              title={isDraft ? `Draft version ${latest.version}` : 'Start a new draft'}
              description={
                isDraft
                  ? 'Saving replaces this draft. It is checked against the template type’s schema.'
                  : `Saving creates draft version ${latest.version + 1} from version ${latest.version}; the published version stays in use until you publish.`
              }
            >
              {can(staff, 'templates:manage') ? (
                <DraftEditor
                  templateId={template.id}
                  content={pretty(latest.content)}
                  variablesSchema={pretty(latest.variablesSchema)}
                />
              ) : (
                <JsonFigure caption="Content (read only)">{pretty(latest.content)}</JsonFigure>
              )}
            </Card>
            <Card
              title="Preview"
              description="Render a version with sample variables. Nothing is saved or sent."
            >
              <PreviewPanel templateId={template.id} versions={previewVersions} />
            </Card>
          </div>
          <div className={RECORD_COLUMN}>
            <Card title="About">
              <Facts
                items={[
                  { key: 'type', label: 'Type', value: template.type.replace('_', ' ') },
                  { key: 'key', label: 'Key', value: <code className={CODE}>{template.key}</code> },
                  {
                    key: 'published',
                    label: 'Published version',
                    value: template.publishedVersion ?? 'None',
                  },
                  {
                    key: 'latest',
                    label: 'Latest version',
                    value: `${latest.version} (${latest.status})`,
                  },
                  { key: 'updated', label: 'Updated', value: moment(template.updatedAt) },
                  {
                    key: 'advanced',
                    label: 'Plan',
                    value: template.advanced ? 'Advanced: Pro plan only' : 'Every business',
                  },
                ]}
              />
              {can(staff, 'templates:manage') && (
                <form action={setTemplateAdvanced}>
                  <input type="hidden" name="templateId" value={template.id} />
                  <input
                    type="hidden"
                    name="advanced"
                    value={template.advanced ? 'false' : 'true'}
                  />
                  <Button type="submit" variant="secondary" size="sm">
                    {template.advanced ? 'Open it to every business' : 'Mark advanced (Pro only)'}
                  </Button>
                </form>
              )}
              {canPublish && (
                <div className="flex flex-wrap items-center gap-2">
                  {isDraft && (
                    <form action={publishTemplate}>
                      <input type="hidden" name="templateId" value={template.id} />
                      <Button type="submit">Publish version {latest.version}</Button>
                    </form>
                  )}
                  {template.publishedVersion !== null && (
                    <form action={unpublishTemplate}>
                      <input type="hidden" name="templateId" value={template.id} />
                      <Button type="submit" variant="danger">
                        Unpublish
                      </Button>
                    </form>
                  )}
                </div>
              )}
            </Card>
            <Card flush title="Versions">
              <TableScroll label={`Versions of ${template.name}: ${template.versions.length}`}>
                <table>
                  <caption>
                    Versions of {template.name}: {template.versions.length}
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Version</th>
                      <th scope="col">Status</th>
                      <th scope="col">Created</th>
                      <th scope="col">Published</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...template.versions].reverse().map((v) => (
                      <tr key={v.version}>
                        <td>{v.version}</td>
                        <td>
                          {v.version === template.publishedVersion ? (
                            <Badge tone="success">In use</Badge>
                          ) : (
                            v.status
                          )}
                        </td>
                        <td>{moment(v.createdAt)}</td>
                        <td>{v.publishedAt ? moment(v.publishedAt) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </Card>
          </div>
        </div>
      )}
    </Page>
  );
}
