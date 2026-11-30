// The SLA page lists the registry's keys tagged `sla` with their values in force (configuration.md
// §10 S3): no limit is copied into Ops. The keys and tags here are the registry's own (core-api's
// settings.test.ts pins the tagged list the page shows).
import { describe, expect, it } from 'vitest';
import type { SettingDefinition, SettingListing } from '../src/lib/settings';
import { slaRows } from '../src/lib/slas';

const definition = (key: string, over: Partial<SettingDefinition> = {}): SettingDefinition => ({
  key,
  type: { kind: 'duration', unit: 'days', min: 1, max: 90 },
  unit: 'days',
  default: 7,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'support:manage',
  scopes: ['default'],
  public: true,
  policy: null,
  tags: [],
  group: 'Support › Tickets',
  label: 'Reopened within',
  help: 'Days after its resolution in which a customer may reopen a ticket.',
  ...over,
});
/** As the registry declares them: the grievance redress window and the damage claim window. */
const grievance = definition('support.deadlines.grievance.resolve_days', {
  type: { kind: 'duration', unit: 'days', min: 1, max: 30 },
  tags: ['sla'],
  group: 'Support › Grievances',
  label: 'Resolved within',
});
const claims = definition('commerce.claims.window_hours', {
  type: { kind: 'duration', unit: 'hours', min: 1, max: 720 },
  unit: 'hours',
  tags: ['sla'],
  group: 'Orders › Claims',
  label: 'Damage reported within',
});

const listing = (key: string, values: [string, unknown][]): SettingListing => ({
  key,
  scopes: values.map(([scope, value]) => ({
    scope,
    value,
    source: 'default' as const,
    row: null,
    next: null,
  })),
  drafts: [],
});

describe('slaRows', () => {
  it('lists only keys tagged sla, with the value in force and the console page', () => {
    const rows = slaRows(
      [grievance, definition('support.tickets.reopen_days'), claims],
      [
        listing('support.deadlines.grievance.resolve_days', [['default', 21]]),
        listing('support.tickets.reopen_days', [['default', 10]]),
        listing('commerce.claims.window_hours', [
          ['default', 48],
          ['category:tiles', 24],
        ]),
      ],
    );
    expect(rows.map((r) => [r.key, r.limit, r.scoped, r.href])).toEqual([
      ['support.deadlines.grievance.resolve_days', '21 days', 0, '/settings/support-grievances'],
      ['commerce.claims.window_hours', '48 hours', 1, '/settings/orders-claims'],
    ]);
  });

  it('reads the narrow SLA listing, with no console links for staff who cannot open it', () => {
    const rows = slaRows(
      [claims],
      [{ key: claims.key, scopes: [{ scope: 'default', value: 72 }] }],
      false,
    );
    expect(rows).toMatchObject([{ key: claims.key, limit: '72 hours', href: null }]);
  });

  it('says so when a value could not be read', () => {
    expect(slaRows([grievance], [])[0]?.limit).toBe('—');
  });
});
