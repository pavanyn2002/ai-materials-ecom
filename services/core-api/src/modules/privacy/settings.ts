// Data rights' settings (docs/design/data-rights.md Q1, Q2): the cooling-off before an erasure and
// how long a download is kept. Read when a request is made, so a change applies to later requests.
import { defineSetting, int } from '../settings';

const rights = {
  unit: 'days',
  kind: 'commercial',
  timing: 'immediate',
  approval: 'two',
  edit: 'config:manage',
  scopes: ['default'],
  public: false,
  group: 'Privacy › Data rights',
} as const;

/** Q1: long enough to undo a mistake or a stolen phone, well inside the 30 days we publish. */
export const ERASURE_COOLING_OFF = defineSetting({
  ...rights,
  key: 'privacy.rights.erasure_cooling_off_days',
  type: int({ min: 0, max: 30 }),
  default: 7,
  label: 'Cooling-off before an erasure',
  help: 'Days between a customer asking to erase their account and the erasure, during which they can cancel it.',
});

/** Q2: the bundle is deleted after this; each link lasts minutes. */
export const EXPORT_KEPT = defineSetting({
  ...rights,
  key: 'privacy.rights.export_kept_days',
  type: int({ min: 1, max: 30 }),
  default: 7,
  label: 'A data download kept',
  help: 'Days a customer’s data download stays available before it is deleted.',
});

export const privacySettings = [ERASURE_COOLING_OFF, EXPORT_KEPT] as const;
