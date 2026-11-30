// The jargon dictionary's seed (docs/design/listing-extraction.md §2): sellers' common words for
// the seeded categories' standard values, for every category. Migration 0116 inserts these rows
// (ids fixed, `created_by` system); tests put them back after each run. Ops edit them from there.
import { normaliseTerm } from './rules';

/** `[attribute key, the seller's word, the standard value]`. */
const WORDS: readonly (readonly [string, string, string])[] = [
  // Finishes (tiles, laminates).
  ['finish', 'gloss', 'glossy'],
  ['finish', 'GL', 'glossy'],
  ['finish', 'HG', 'high_gloss'],
  ['finish', 'matte', 'matt'],
  ['finish', 'MT', 'matt'],
  ['finish', 'rustic', 'textured'],
  // Tile bodies.
  ['material', 'GVT', 'vitrified'],
  ['material', 'PGVT', 'vitrified'],
  ['material', 'DCVT', 'vitrified'],
  ['material', 'double charge', 'vitrified'],
  ['material', 'marble', 'natural_stone'],
  ['material', 'granite', 'natural_stone'],
  // Plywood grades and boards.
  ['grade', 'BWP', 'bwp'],
  ['grade', 'boiling water proof', 'bwp'],
  ['grade', 'BWR', 'bwr'],
  ['grade', 'MR', 'mr'],
  ['grade', 'commercial', 'mr'],
  ['grade', 'IS 710', 'marine'],
  ['grade', 'FR', 'fire_retardant'],
  ['board_type', 'ply', 'plywood'],
  ['board_type', 'blockboard', 'block_board'],
  // Flooring and panels.
  ['type', 'stone plastic composite', 'spc'],
  ['type', 'LVT', 'vinyl'],
  ['type', 'engineered', 'engineered_wood'],
  ['material', 'wood plastic composite', 'wpc'],
  // Sanitaryware.
  ['type', 'EWC', 'wc'],
  ['type', 'commode', 'wc'],
  ['type', 'basin', 'wash_basin'],
  ['mounting', 'wall hung', 'wall'],
  ['mounting', 'table top', 'countertop'],
  // Rooms.
  ['room', 'toilet', 'bathroom'],
  ['room', 'washroom', 'bathroom'],
  ['room', 'hall', 'living'],
  // Sizes sold in feet, in the millimetres the catalogue lists.
  ['size', '1x1', '300x300'],
  ['size', '2x2', '600x600'],
  ['size', '2x4', '600x1200'],
  ['size', '8x4', '2440x1220'],
  ['water_resistant', 'waterproof', 'yes'],
];

const ID = (n: number) => `ljg_01M4TJARGN0000000000000${String(n).padStart(3, '0')}`;

/** The seeded rows, as migration 0116 inserts them. */
export const JARGON_SEED = WORDS.map(([attributeKey, term, value], i) => ({
  id: ID(i + 1),
  categoryId: null,
  attributeKey,
  term,
  termKey: normaliseTerm(term),
  value,
  createdBy: 'system',
  updatedBy: 'system',
}));
