// The starting category tree: PRD §5.1's list, one level, with the attributes products are
// compared on. Ops refines it from here. Quality Control Orders follow design §9 Q1, to be
// confirmed by the legal review (R1-47).
import type { CatalogueService, CategoryInput } from './service';
import type { AttributeDef } from './rules';

type Def = Omit<AttributeDef, 'required' | 'facet'> & { required?: boolean; facet?: boolean };
const attr = (def: Def): AttributeDef => ({ required: false, facet: false, ...def });
const enumOf = (key: string, label: string, level: Def['level'], options: string[], extra = {}) =>
  attr({ key, label, type: 'enum', level, options, required: true, facet: true, ...extra });
const num = (key: string, label: string, unit: string, extra: Partial<Def> = {}) =>
  attr({ key, label, type: 'number', unit, level: 'variant', required: true, ...extra });
const text = (key: string, label: string, extra: Partial<Def> = {}) =>
  attr({ key, label, type: 'text', level: 'variant', required: true, ...extra });
const colour = text('colour', 'Colour', { required: false, facet: true });

const FINISHES = ['matt', 'glossy', 'satin', 'textured', 'polished'];

export const SEED_CATEGORIES: CategoryInput[] = [
  {
    slug: 'tiles',
    name: 'Tiles',
    attributes: [
      enumOf('material', 'Material', 'product', [
        'ceramic',
        'vitrified',
        'porcelain',
        'natural_stone',
        'mosaic',
      ]),
      attr({
        key: 'room',
        label: 'Room',
        type: 'multi_enum',
        level: 'product',
        options: ['living', 'bedroom', 'kitchen', 'bathroom', 'outdoor', 'commercial'],
        facet: true,
      }),
      enumOf('finish', 'Finish', 'variant', FINISHES),
      text('size', 'Size (mm)', { facet: true }),
      num('thickness', 'Thickness', 'mm', { required: false }),
      colour,
      num('pieces_per_box', 'Pieces per box', 'pcs'),
      num('coverage_per_box', 'Coverage per box', 'sqft'),
    ],
  },
  {
    slug: 'laminates-veneers',
    name: 'Laminates & veneers',
    attributes: [
      enumOf('type', 'Type', 'product', ['laminate', 'veneer']),
      enumOf('finish', 'Finish', 'variant', [...FINISHES, 'high_gloss', 'suede']),
      num('thickness', 'Thickness', 'mm', { facet: true }),
      text('size', 'Sheet size'),
      colour,
    ],
  },
  {
    slug: 'plywood-boards',
    name: 'Plywood & boards',
    bisScheme: 'licence',
    bisStandard: 'IS 303',
    attributes: [
      enumOf('board_type', 'Board', 'product', ['plywood', 'block_board', 'flush_door']),
      enumOf('grade', 'Grade', 'product', ['mr', 'bwr', 'bwp', 'marine', 'fire_retardant']),
      num('thickness', 'Thickness', 'mm', { facet: true }),
      text('size', 'Sheet size'),
    ],
  },
  {
    slug: 'flooring',
    name: 'Flooring',
    attributes: [
      enumOf('type', 'Type', 'product', [
        'laminate',
        'vinyl',
        'spc',
        'engineered_wood',
        'hardwood',
        'carpet',
      ]),
      attr({
        key: 'water_resistant',
        label: 'Water resistant',
        type: 'boolean',
        level: 'product',
        facet: true,
      }),
      num('thickness', 'Thickness', 'mm', { facet: true }),
      text('plank_size', 'Plank size', { required: false }),
      colour,
      num('coverage_per_box', 'Coverage per box', 'sqft'),
    ],
  },
  {
    slug: 'wallpaper',
    name: 'Wallpaper',
    attributes: [
      enumOf('material', 'Material', 'product', ['vinyl', 'non_woven', 'paper', 'fabric']),
      enumOf(
        'pattern',
        'Pattern',
        'product',
        ['solid', 'floral', 'geometric', 'textured', 'kids', 'abstract'],
        { required: false },
      ),
      text('colour', 'Colour', { facet: true }),
      text('roll_size', 'Roll size'),
      num('coverage_per_roll', 'Coverage per roll', 'sqft'),
    ],
  },
  {
    slug: 'louvers-panels',
    name: 'Louvers & panels',
    attributes: [
      enumOf('material', 'Material', 'product', ['wpc', 'pvc', 'mdf', 'wood', 'aluminium']),
      enumOf('application', 'Use', 'product', ['interior', 'exterior'], { required: false }),
      text('panel_size', 'Panel size'),
      colour,
    ],
  },
  {
    slug: 'sanitaryware',
    name: 'Sanitaryware',
    attributes: [
      enumOf('type', 'Type', 'product', ['wc', 'wash_basin', 'urinal', 'bathtub', 'cistern']),
      enumOf('mounting', 'Mounting', 'product', ['floor', 'wall', 'countertop', 'under_counter'], {
        required: false,
      }),
      colour,
    ],
  },
  {
    slug: 'faucets',
    name: 'Faucets',
    attributes: [
      enumOf('type', 'Type', 'product', [
        'basin_mixer',
        'wall_mixer',
        'shower',
        'sink_tap',
        'bib_cock',
        'pillar_cock',
        'diverter',
      ]),
      enumOf('material', 'Material', 'product', ['brass', 'stainless_steel', 'abs'], {
        facet: false,
      }),
      enumOf('finish', 'Finish', 'variant', [
        'chrome',
        'matt_black',
        'brushed_gold',
        'rose_gold',
        'stainless',
      ]),
    ],
  },
  {
    slug: 'kitchen-hardware',
    name: 'Kitchen & hardware',
    attributes: [
      enumOf('type', 'Type', 'product', [
        'hinge',
        'channel',
        'handle',
        'lock',
        'basket',
        'drawer_system',
        'sink',
      ]),
      enumOf(
        'finish',
        'Finish',
        'variant',
        ['chrome', 'nickel', 'matt_black', 'stainless', 'brass', 'gold'],
        { required: false },
      ),
      text('size', 'Size', { required: false }),
    ],
  },
  {
    slug: 'lighting',
    name: 'Lighting',
    bisScheme: 'registration',
    bisStandard: 'IS 16102',
    attributes: [
      enumOf('type', 'Type', 'product', [
        'ceiling',
        'panel',
        'downlight',
        'strip',
        'wall',
        'pendant',
        'bulb',
        'tube',
      ]),
      num('wattage', 'Wattage', 'W', { facet: true }),
      num('colour_temperature', 'Colour temperature', 'K', { facet: true }),
    ],
  },
  {
    slug: 'paints',
    name: 'Paints',
    attributes: [
      enumOf('type', 'Type', 'product', [
        'interior_emulsion',
        'exterior_emulsion',
        'enamel',
        'primer',
        'putty',
        'wood_finish',
        'waterproofing',
      ]),
      enumOf('finish', 'Finish', 'product', ['matt', 'satin', 'gloss', 'eggshell'], {
        required: false,
      }),
      attr({
        key: 'coverage_per_litre',
        label: 'Coverage per litre',
        type: 'number',
        unit: 'sqft',
        level: 'product',
      }),
      colour,
      num('pack_size', 'Pack size', 'l', { facet: true }),
    ],
  },
  {
    slug: 'adhesives-tools',
    name: 'Adhesives & tools',
    attributes: [
      enumOf('type', 'Type', 'product', [
        'tile_adhesive',
        'grout',
        'sealant',
        'wood_adhesive',
        'epoxy',
        'tool',
      ]),
      text('pack_size', 'Pack size'),
      colour,
    ],
  },
].map((category, index) => ({
  position: (index + 1) * 10,
  legalMetrology: true,
  bisScheme: null,
  bisStandard: null,
  ...category,
})) as CategoryInput[];

/** Creates the seed categories that are missing, by slug; returns how many it created. */
export async function seedCatalogue(
  catalogue: CatalogueService,
  actor: { userId: string },
): Promise<number> {
  const existing = new Set(
    [...(await catalogue.categories.list()).byId.values()].map((c) => c.slug),
  );
  let created = 0;
  for (const input of SEED_CATEGORIES.filter((c) => !existing.has(c.slug))) {
    await catalogue.categories.create(null, input, actor);
    created += 1;
  }
  return created;
}
