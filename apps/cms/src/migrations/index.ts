import * as migration_20261014_035259_initial from './20261014_035259_initial';
import * as migration_20261016_174045_media_prefix from './20261016_174045_media_prefix';
import * as migration_20261023_091728_events from './20261023_091728_events';
import * as migration_20261025_041919_courses from './20261025_041919_courses';

export const migrations = [
  {
    up: migration_20261014_035259_initial.up,
    down: migration_20261014_035259_initial.down,
    name: '20261014_035259_initial',
  },
  {
    up: migration_20261016_174045_media_prefix.up,
    down: migration_20261016_174045_media_prefix.down,
    name: '20261016_174045_media_prefix',
  },
  {
    up: migration_20261023_091728_events.up,
    down: migration_20261023_091728_events.down,
    name: '20261023_091728_events',
  },
  {
    up: migration_20261025_041919_courses.up,
    down: migration_20261025_041919_courses.down,
    name: '20261025_041919_courses',
  },
];
