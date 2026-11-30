// Boards' settings (docs/design/configuration.md §10 S3): how many boards a customer keeps and
// things on each, how long a client link lives and a designer's highest margin. Each default is the
// constant it replaced (C10); the routes' and the database's bounds stay the hard bounds.
import { bps, defineSetting, int } from '../settings';
import { MAX_MARGIN_BPS, SHARE_DAYS } from './client-rules';
import { MAX_BOARDS, MAX_ITEMS } from './rules';

const limit = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'catalogue:manage',
  scopes: ['default'],
  public: true,
} as const;

export const BOARDS_PER_CUSTOMER = defineSetting({
  ...limit,
  key: 'boards.limits.max_boards',
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  default: MAX_BOARDS,
  group: 'Storefront › Boards',
  label: 'Boards a customer keeps',
  help: 'The most boards one customer may keep.',
});

export const ITEMS_PER_BOARD = defineSetting({
  ...limit,
  key: 'boards.limits.max_items',
  // The route takes at most MAX_ITEMS things with a new board: the setting moves below it.
  type: int({ min: 1, max: MAX_ITEMS }),
  unit: 'count',
  default: MAX_ITEMS,
  group: 'Storefront › Boards',
  label: 'Things on a board',
  help: 'The most products one board holds.',
});

export const CLIENT_LINK_DAYS = defineSetting({
  ...limit,
  key: 'boards.client.link_days',
  type: int({ min: 1, max: 365 }),
  unit: 'days',
  default: SHARE_DAYS,
  group: 'Storefront › Client boards',
  label: 'A client link lasts',
  help: 'Days a designer’s link to a client board stays open; a link keeps the end it was made with.',
});

export const MAX_MARGIN = defineSetting({
  ...limit,
  key: 'boards.client.max_margin_bps',
  type: bps({ min: 0, max: MAX_MARGIN_BPS }),
  unit: 'bps',
  default: MAX_MARGIN_BPS,
  group: 'Storefront › Client boards',
  label: 'Highest designer margin',
  help: 'The most a designer may add to trade prices for a client, at most 100%.',
});

export const boardSettings = [
  BOARDS_PER_CUSTOMER,
  ITEMS_PER_BOARD,
  CLIENT_LINK_DAYS,
  MAX_MARGIN,
] as const;
