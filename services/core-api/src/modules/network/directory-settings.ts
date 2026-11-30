// The public directory's settings (docs/design/public-directory.md §8, TV-04): its switch (TP-00's
// catalogue, behind the mode's `publicDirectory` gate, D9) and how many cards a page shows (D3).
// Shipped defaults until someone edits; the owner's to confirm.
import { boolean, defineSetting, int } from '../settings';

const GROUP = 'Network › Public directory';
const limit = {
  kind: 'commercial',
  timing: 'immediate',
  approval: 'one',
  edit: 'network:manage',
  scopes: ['default'],
  public: false,
  group: GROUP,
} as const;

export const DIRECTORY_ENABLED = defineSetting({
  ...limit,
  key: 'network.directory.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  // platform-mode.md §2: a company's deployment has no directory (its gate is off there too).
  modeDefaults: { company: false },
  label: 'The public directory of verified vendors',
  // Owner to confirm the default.
  help: 'On: verified vendors’ published profiles are listed and searchable at /pros, and a profile’s form sends the enquiry to that vendor. Off: no directory, and profiles’ forms go to the enquiry inbox.',
});

export const DIRECTORY_PAGE_SIZE = defineSetting({
  ...limit,
  key: 'network.directory.page_size',
  type: int({ min: 6, max: 60 }),
  unit: 'count',
  default: 24,
  label: 'Profiles on a directory page',
  // Owner to confirm the default.
  help: 'How many vendors one page of the directory shows.',
});

export const directorySettings = [DIRECTORY_ENABLED, DIRECTORY_PAGE_SIZE] as const;
