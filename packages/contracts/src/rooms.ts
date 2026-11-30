// Room tags on quote sections (docs/design/quote-comparison.md §2): one vocabulary, so two vendors'
// "Kitchen" and "Modular kitchen" sections line up in the customer's comparison. Templates (core-api)
// validate against it, Pro offers it in the template editor, and the comparison reads its labels.
// Order is the order rooms appear in a comparison; lines in no room come last, as "Other".

export const ROOM_TAGS = [
  'whole_home',
  'living',
  'dining',
  'kitchen',
  'master_bedroom',
  'bedroom_2',
  'bedroom_3',
  'kids_bedroom',
  'guest_bedroom',
  'bathroom',
  'master_bathroom',
  'balcony',
  'utility',
  'pooja',
  'foyer',
  'study',
  'terrace',
  'exterior',
] as const;
export type RoomTag = (typeof ROOM_TAGS)[number];

export const ROOM_LABELS: Record<RoomTag, string> = {
  whole_home: 'Whole home',
  living: 'Living room',
  dining: 'Dining',
  kitchen: 'Kitchen',
  master_bedroom: 'Master bedroom',
  bedroom_2: 'Bedroom 2',
  bedroom_3: 'Bedroom 3',
  kids_bedroom: 'Kids’ bedroom',
  guest_bedroom: 'Guest bedroom',
  bathroom: 'Bathroom',
  master_bathroom: 'Master bathroom',
  balcony: 'Balcony',
  utility: 'Utility',
  pooja: 'Pooja room',
  foyer: 'Foyer',
  study: 'Study',
  terrace: 'Terrace',
  exterior: 'Exterior',
};

/** The group for lines in a section with no room tag. */
export const OTHER_ROOM_LABEL = 'Other';

/** What a quote line may state about its materials; the comparison shows where these differ. */
export const SPEC_KEYS = ['material', 'brand', 'finish'] as const;
export type SpecKey = (typeof SPEC_KEYS)[number];

export const SPEC_LABELS: Record<SpecKey, string> = {
  material: 'Material',
  brand: 'Brand',
  finish: 'Finish',
};

const normal = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * A section's room: its tag, or else a title that is exactly a room's label or tag (so "Bathroom"
 * in a template written before tags lines up); otherwise none ("Other").
 */
export function roomOf(section: { room?: string | null; title?: string | null }): RoomTag | null {
  if (section.room && (ROOM_TAGS as readonly string[]).includes(section.room)) {
    return section.room as RoomTag;
  }
  const title = normal(section.title ?? '');
  if (!title) return null;
  return (
    ROOM_TAGS.find(
      (tag) => normal(ROOM_LABELS[tag]) === title || tag.replace(/_/g, ' ') === title,
    ) ?? null
  );
}
