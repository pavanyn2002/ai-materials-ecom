// Cities' settings (docs/design/adaptability.md §7, D-ADAPT-13): how many PIN prefixes one city's
// service area holds. The registry's range is the company's; the database keeps only the ceiling.
import { defineSetting, int } from '../settings';
import { PREFIXES_CEILING, PREFIXES_MAX } from './rules';

export const CITY_MAX_PINCODE_PREFIXES = defineSetting({
  key: 'cities.registry.max_pincode_prefixes',
  type: int({ min: 1, max: PREFIXES_CEILING }),
  unit: 'count',
  default: PREFIXES_MAX,
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'cities:manage',
  scopes: ['default'],
  public: false,
  group: 'Cities › Service areas',
  label: 'PIN prefixes per city',
  help: `The most PIN code prefixes one city's service area holds (a metro region needs more); at most ${PREFIXES_CEILING}.`,
});

export const cityRegistrySettings = [CITY_MAX_PINCODE_PREFIXES] as const;
