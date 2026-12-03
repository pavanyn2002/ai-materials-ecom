// The tax page per edition (docs/design/editions.md §2.2, §4.4): the labour levies fall on
// Projects' work payouts (`labour`), so without Projects the page neither reads them from Payments
// nor shows their card; the returns every product files stay. Combined reads and shows everything,
// as before (E4).
import { editionFrom, type Edition } from '@platform/kernel';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const pay = { GET: vi.fn() };
let current: Edition = 'combined';

vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('../src/lib/server', () => ({
  payments: () => pay,
  edition: async () => editionFrom({ edition: current }),
  publicSettingsAt: async () => ({}),
  requireStaff: async () => ({
    token: 'tok',
    userId: 'usr_me',
    displayName: null,
    roles: ['finance'],
    permissions: ['payments:tax:read'],
  }),
  can: (staff: { permissions: string[] }, p: string) => staff.permissions.includes(p),
}));

const { default: TaxPage } = await import('../src/app/(shell)/finance/tax/page');

async function render(edition: Edition) {
  current = edition;
  return renderToStaticMarkup(
    await TaxPage({
      searchParams: Promise.resolve({ month: '2026-10', fy: '2026-27', quarter: '3' }),
    }),
  );
}

const asked = () => pay.GET.mock.calls.map(([path]) => path as string);

beforeEach(() => {
  pay.GET.mockReset();
  pay.GET.mockResolvedValue({ data: undefined, error: undefined, response: { status: 200 } });
});

describe('the tax page per edition', () => {
  it.each(['combined', 'projects'] as const)(
    'reads and shows the labour levies in %s',
    async (e) => {
      const html = await render(e);
      expect(asked()).toContain('/v1/tax/labour-levies');
      expect(html).toContain('Labour levies');
    },
  );

  it('neither reads nor shows the labour levies without Projects', async () => {
    const html = await render('materials');
    expect(asked()).not.toContain('/v1/tax/labour-levies');
    expect(html).not.toContain('Labour levies');
    expect(asked()).toContain('/v1/tax/tds-194o');
    expect(html).toContain('Levies besides GST');
  });
});
