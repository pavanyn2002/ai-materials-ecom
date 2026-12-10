// Names in place of raw ids and the self-refreshing line (FI-07), without Next.js running: a name
// where one was read with the id kept on hover, the id itself where none was, and what the
// refreshing line says.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const { AutoRefresh } = await import('../src/components/auto-refresh');
const { NameOrId } = await import('../src/components/person');

const ASKER = `usr_${'1'.repeat(26)}`;
const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);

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
});
