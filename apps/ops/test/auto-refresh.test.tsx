// Names in place of raw ids and the self-refreshing line (FI-07), without Next.js running: a name
// where one was read with the id kept on hover, the id itself where none was, a request's asker and
// a cancel's milestones by name, and what the refreshing line says.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { decisionRow, type Decision } from '../src/lib/decisions';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const { AutoRefresh } = await import('../src/components/auto-refresh');
const { DecisionRequest } = await import('../src/components/decision-request');
const { NameOrId } = await import('../src/components/person');

const ASKER = `usr_${'1'.repeat(26)}`;
const OTHER = `usr_${'2'.repeat(26)}`;
const MILESTONE = `pms_${'3'.repeat(26)}`;
const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

const cancel: Decision = {
  kind: 'project_cancel',
  subjectId: `prj_${'4'.repeat(26)}`,
  projectId: `prj_${'4'.repeat(26)}`,
  seq: 1,
  note: 'The customer moved city.',
  status: 'pending',
  requestedBy: ASKER,
  requestedAt: '2026-10-16T06:00:00Z',
  decidedBy: null,
  decidedAt: null,
  declineNote: null,
  refundPaise: null,
  allocation: [
    { milestoneId: MILESTONE, releasePaise: '500000', basis: 'Half done', evidenceIds: [] },
  ],
};

describe('the self-refreshing line', () => {
  it('says the page updates by itself', () => {
    const line = html(<AutoRefresh />);
    expect(line).toContain('updates by itself');
    expect(line).toContain('role="status"');
  });
});

describe('a name in place of an id', () => {
  it('shows the name with the id on hover, and the id itself without a name', () => {
    expect(html(<NameOrId id={ASKER} name="Asha Rao" />)).toBe(
      `<span title="${ASKER}">Asha Rao</span>`,
    );
    for (const name of [undefined, null, '']) {
      const shown = html(<NameOrId id={ASKER} name={name} />);
      expect(shown).toContain(`>${ASKER}</code>`);
    }
  });

  it('names a request’s asker and a cancel’s milestones where the screen read them', () => {
    const action = () => undefined;
    const named = html(
      <DecisionRequest
        row={decisionRow(cancel, OTHER, true, undefined, new Map([[ASKER, 'Asha Rao']]))}
        fields={{ projectId: cancel.subjectId }}
        approve={action}
        decline={action}
        milestoneTitles={new Map([[MILESTONE, 'Framing']])}
      />,
    );
    expect(named).toContain(`<span title="${ASKER}">Asha Rao</span>`);
    expect(named).toContain(`<span title="${MILESTONE}">Framing</span>`);
    // No names read (Finance, or the read failed): the ids show, as before.
    const bare = html(
      <DecisionRequest
        row={decisionRow(cancel, OTHER, true)}
        fields={{ projectId: cancel.subjectId }}
        approve={action}
        decline={action}
      />,
    );
    expect(bare).toContain(`>${ASKER}</code>`);
    expect(bare).toContain(`>${MILESTONE}</code>`);
  });
});
