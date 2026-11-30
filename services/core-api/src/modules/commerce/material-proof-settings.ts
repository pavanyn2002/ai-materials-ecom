// Proof of material authenticity: its settings (docs/design/material-proof.md §7; TP-06). Each
// is a shipped default until someone edits it, for the owner to confirm.
import { boolean, defineSetting, int, type SettingDefinition, type SettingType } from '../settings';

type Described<T extends SettingType> = Pick<
  SettingDefinition<T>,
  'key' | 'type' | 'unit' | 'default' | 'public' | 'group' | 'label' | 'help' | 'scopes'
>;
/** A limit Commerce edits alone, in force once saved. */
const limit = <const T extends SettingType>(d: Described<T>) =>
  defineSetting<T>({
    kind: 'commercial',
    timing: 'immediate',
    approval: 'one',
    edit: 'commerce:manage',
    ...d,
  });

const GROUP = 'Orders › Material certificates';

export const MATERIAL_PROOF_ENABLED = limit({
  key: 'commerce.material_proof.enabled',
  type: boolean(),
  unit: 'flag',
  default: true,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Test certificates, checks at receipt and authorised badges in search',
  help: 'On: sellers attach test certificates to orders, buyers record their checks, search cards show the authorised-seller badge and the project home lists the materials used. Off: nothing new is attached or checked, no badge in search and no category gate; what was recorded stays readable.',
});

export const MATERIAL_PROOF_REQUIRED = limit({
  key: 'commerce.material_proof.required',
  type: boolean(),
  unit: 'flag',
  default: false,
  public: false,
  scopes: ['default', 'category'],
  group: GROUP,
  label: 'Goods need a test certificate before they leave',
  help: 'Per category with the scope category:<id>: on for a category or any of its ancestors, a line of it is not dispatched, sent in a part or accepted for the carrier until a certificate names it. Owner to choose the categories (TMT bars, cement).',
});

export const MATERIAL_PROOF_MAX = limit({
  key: 'commerce.material_proof.max_per_order',
  type: int({ min: 1, max: 100 }),
  unit: 'count',
  default: 30,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Test certificates per order',
  // Owner to confirm the default.
  help: 'Most active certificates one order carries.',
});

export const MATERIAL_PROOF_WRITES = limit({
  key: 'commerce.material_proof.writes_per_hour',
  type: int({ min: 10, max: 2000 }),
  unit: 'count',
  default: 120,
  public: false,
  scopes: ['default'],
  group: GROUP,
  label: 'Certificate and check changes a person makes an hour',
  // Owner to confirm the default.
  help: 'Attaching, withdrawing and checking, per person.',
});

export const materialProofSettings = [
  MATERIAL_PROOF_ENABLED,
  MATERIAL_PROOF_REQUIRED,
  MATERIAL_PROOF_MAX,
  MATERIAL_PROOF_WRITES,
] as const;
