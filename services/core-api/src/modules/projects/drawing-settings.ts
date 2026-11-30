// Drawings, transmittals and RFIs' settings (docs/design/drawings-rfis.md §7): per business
// (`party:<org id>`), each with the recommended default for the owner to confirm. No switch (R1).
import {
  defineSetting,
  int,
  type SettingDefinition,
  type SettingsReader,
  type SettingType,
} from '../settings';
import { DRAWINGS_CEILING, DUE_DAYS_CEILING, FILES_CEILING } from './drawing-rules';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'label' | 'help'
>;

const GROUP = 'Projects › Drawings and RFIs';

/** A limit Ops edit alone, in force once saved, for the business named or for all. */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'config:manage',
    scopes: ['default', 'party'],
    group: GROUP,
    ...d,
  });

export const DRAWINGS_MAX_DRAWINGS = limit({
  key: 'projects.drawings.max_drawings',
  type: int({ min: 1, max: DRAWINGS_CEILING }),
  unit: 'count',
  default: 500,
  public: false,
  label: 'Drawings in one project’s register',
  // Owner to confirm the default.
  help: 'Another drawing is refused past this many. Per business.',
});

export const DRAWINGS_MAX_FILES = limit({
  key: 'projects.drawings.max_files',
  type: int({ min: 1, max: FILES_CEILING }),
  unit: 'count',
  default: 10,
  public: false,
  label: 'Files in one drawing revision',
  // Owner to confirm the default.
  help: 'A revision carries 1 to this many PDFs or images. Per business.',
});

export const DRAWINGS_RFI_DUE_DAYS = limit({
  key: 'projects.drawings.rfi_due_days',
  type: int({ min: 1, max: DUE_DAYS_CEILING }),
  unit: 'days',
  default: 7,
  public: false,
  label: 'An RFI is due this many days after it is raised',
  // Owner to confirm the default.
  help: 'The due date an RFI takes when the person raising it gives none. Per business.',
});

export const drawingSettings = [
  DRAWINGS_MAX_DRAWINGS,
  DRAWINGS_MAX_FILES,
  DRAWINGS_RFI_DUE_DAYS,
] as const;

/** A business's drawing settings now (§7). */
export interface DrawingTerms {
  maxDrawings: number;
  maxFiles: number;
  rfiDueDays: number;
}

export function drawingTerms(settings: SettingsReader, orgId: string, at: Date): DrawingTerms {
  const party = `party:${orgId}`;
  return {
    maxDrawings: settings.at(DRAWINGS_MAX_DRAWINGS, at, party),
    maxFiles: settings.at(DRAWINGS_MAX_FILES, at, party),
    rfiDueDays: settings.at(DRAWINGS_RFI_DUE_DAYS, at, party),
  };
}
