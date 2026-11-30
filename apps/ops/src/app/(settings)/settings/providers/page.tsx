// Providers (adaptability.md §8; R3-32, R3-33; config-console-screens.md): the provider instances
// running here (ready or why not, taking new work or not, the last test), each one's "test
// connection" for staff holding providers:manage, and the adapters this release ships by kind
// (stand-ins marked, the secret's key names they read, never a value). An instance holds no
// secret: it names a secret kept in the secrets store, which only core-api reads, for a test.
// Instances are drafted and activated in Customise, as every definition is (two people).
// In the admin's look (TF-UI-40): the instances in a list card, the adapters in cards.
import type { Metadata } from 'next';
import Link from 'next/link';
import { CODE, HINT, ListCard, OpsHead, Page, ROW_LINK } from '../../../../components/ds';
import { Flash, one, type SearchParams } from '../../../../components/flash';
import { Badge, Card, EmptyState, TableScroll } from '../../../../components/kit';
import { PROVIDER_KIND, testText } from '../../../../lib/config-console';
import { moment } from '../../../../lib/orders';
import { can, coreApi } from '../../../../lib/server';
import { attempt, requireCustomiseReader } from '../data';
import { Unavailable } from '../parts';
import { TestButton, TestOutcome } from './parts';

export const metadata: Metadata = { title: 'Providers' };

const PAGE = '/settings/providers';

const read = (token: string) => attempt(() => coreApi(token).GET('/admin/customise/providers'));

type Listing = NonNullable<Awaited<ReturnType<typeof read>>['data']>;
type Instance = Listing['instances'][number];
type Adapter = Listing['adapters'][number];

const historyOf = (key: string) =>
  `/settings/customise/${PROVIDER_KIND}/${encodeURIComponent(key)}`;

function InstanceRow({
  instance: i,
  test,
  manage,
}: {
  instance: Instance;
  test: Listing['tests'][number] | undefined;
  manage: boolean;
}) {
  return (
    <tr>
      <td>
        <Link href={historyOf(i.key)} className={ROW_LINK}>
          <span className="break-all">{i.key}</span>
        </Link>
        <span className={`block ${HINT}`}>
          Revision {i.revision} · adapter <code className={CODE}>{i.adapter}</code>
        </span>
      </td>
      <td>{i.active ? <Badge tone="success">Takes new work</Badge> : <Badge>Stopped</Badge>}</td>
      <td>
        {i.ready ? (
          <Badge tone="success">Ready</Badge>
        ) : (
          <>
            <Badge tone="danger">Not ready</Badge>
            <span className={`block ${HINT}`}>{testText(i.problem ?? 'failed')}</span>
          </>
        )}
      </td>
      <td>
        {test ? (
          <>
            {test.ok ? 'Passed' : testText(test.reason ?? 'failed')}
            <span className={`block ${HINT}`}>
              Revision {test.revision}, {moment(test.testedAt)}
            </span>
          </>
        ) : (
          <span className={HINT}>Not tested</span>
        )}
      </td>
      <td>{manage ? <TestButton itemId={i.itemId} label={i.key} returnTo={PAGE} /> : '—'}</td>
    </tr>
  );
}

function AdapterList({ kind, adapters }: { kind: string; adapters: readonly Adapter[] }) {
  return (
    <Card title={kind}>
      <ul className="flex flex-col gap-3 text-sm">
        {adapters.map((a) => (
          <li key={a.name} className="flex flex-col gap-1">
            <span className="flex flex-wrap items-center gap-2">
              <strong className="font-semibold">{a.label}</strong>
              <code className={CODE}>{a.name}</code>
              {a.production ? null : <Badge tone="warning">Stand-in: not in production</Badge>}
              {a.webhooks ? <Badge tone="info">Webhooks</Badge> : null}
            </span>
            <span className={HINT}>
              {a.secretNames.length === 0
                ? 'Reads no secret.'
                : `Its secret holds: ${a.secretNames.join(', ')}.`}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default async function Providers({ searchParams }: { searchParams: SearchParams }) {
  const staff = await requireCustomiseReader();
  const query = await searchParams;
  const listed = await read(staff.token);
  if (!listed.data) return <Unavailable title="Providers" />;
  const { instances, adapters, remote, tests } = listed.data;
  const manage = can(staff, 'providers:manage');
  const testOf = new Map(tests.map((t) => [t.itemId, t]));
  const kinds = [...new Set(adapters.map((a) => a.kind))].sort();
  const tested = one(query.tested);
  const result = one(query.result);

  return (
    <Page>
      <OpsHead
        title="Providers"
        lede="Who delivers, signs, lends, checks and messages for us. With no instance in force each kind uses the provider its environment configures. An instance names a secret kept in the secrets store; nobody sees its value here. Draft and activate instances in Customise; an instance must pass a test within 24 hours before it is activated."
        counts={[{ key: 'instances', value: instances.length, label: 'instances' }]}
      />
      <Flash notice={one(query.notice)} error={one(query.error)} />
      {instances.map((i) => (
        <TestOutcome
          key={i.itemId}
          itemId={i.itemId}
          tested={tested}
          result={result}
          label={i.key}
        />
      ))}
      <ListCard id="instances" title="Instances here">
        {instances.length === 0 ? (
          <EmptyState
            title="No instance in force"
            body="Every kind uses the provider its environment configures."
            action={
              <Link href={`/settings/customise/${PROVIDER_KIND}`} className={ROW_LINK}>
                Draft an instance
              </Link>
            }
          />
        ) : (
          <TableScroll label="Provider instances">
            <table>
              <caption>Provider instances</caption>
              <thead>
                <tr>
                  <th scope="col">Instance</th>
                  <th scope="col">New work</th>
                  <th scope="col">Ready</th>
                  <th scope="col">Last test</th>
                  <th scope="col">Test</th>
                </tr>
              </thead>
              <tbody>
                {instances.map((i) => (
                  <InstanceRow
                    key={i.itemId}
                    instance={i}
                    test={testOf.get(i.itemId)}
                    manage={manage}
                  />
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </ListCard>
      <p className={HINT}>
        A draft instance is tested on its own page in{' '}
        <Link href={`/settings/customise/${PROVIDER_KIND}`} className={ROW_LINK}>
          Customise
        </Link>
        , before a second person activates it.
      </p>
      {kinds.map((kind) => (
        <AdapterList key={kind} kind={kind} adapters={adapters.filter((a) => a.kind === kind)} />
      ))}
      {remote.length > 0 && (
        <Card title="Kinds run by other services">
          <ul className="flex list-disc flex-col gap-1 ps-5 text-sm">
            {remote.map((r) => (
              <li key={r.kind}>
                <code className={CODE}>{r.kind}</code> in {r.service}: {r.adapters.join(', ')}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  );
}
