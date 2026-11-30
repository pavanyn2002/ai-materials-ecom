// Platform document templates (docs/design/templates.md §2, §9 Q3, Q4): starter plans, the
// placeholder contract, inspection checklists, support macros and saved views. Ops edits them;
// seeding never overwrites an edit (seeds.ts).
import { brand } from '@brand/config';
import type { EditionPart } from '@platform/kernel';
import { settingsVariable } from '@platform/templating';
import type { TemplateType } from './types';

export interface TemplateSeed {
  type: TemplateType;
  key: string;
  name: string;
  content: Record<string, unknown>;
  variablesSchema: Record<string, unknown>;
  /** Variables the seed renders with, in tests and in Ops' preview. */
  example: Record<string, unknown>;
  /** Seeded as a draft, never published by the seed: a machine translation awaiting review. */
  draft?: boolean;
  /**
   * The edition part the template belongs to, when it is one product's (it names that product's
   * settings): seeded only where the part is on (editions.md §4.2). Without it, every edition's.
   */
  part?: EditionPart;
}

const str = { type: 'string' };
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({
  type: 'object',
  required,
  properties,
});
const MONEY = object({
  amountPaise: { type: 'string', pattern: '^\\d+$' },
  currency: { const: 'INR' },
});

const PLAN_VARIABLES = object({
  contractValuePaise: { type: 'string', pattern: '^\\d{1,15}$' },
  startDate: { type: 'string', format: 'date' },
});
const PLAN_EXAMPLE = { contractValuePaise: '12000000', startDate: '2026-11-02' };

const plan = (
  service: string,
  name: string,
  milestones: [string, number, number][],
  /** `standard` is a service's default until Ops choose another; others are starting points. */
  variant = 'standard',
): TemplateSeed => ({
  type: 'plan',
  key: `plan.${service}.${variant}`,
  name,
  content: {
    serviceCode: service,
    milestones: milestones.map(([title, percentBps, durationDays]) => ({
      title,
      percentBps,
      durationDays,
    })),
  },
  variablesSchema: PLAN_VARIABLES,
  example: PLAN_EXAMPLE,
});

/**
 * The facilitator position (D10; compliance note §5.6; compliance.md K8) in plain words; the final
 * wording waits for the owner's legal review (compliance.md Q1), and every clause says so.
 */
const PENDING = '[Draft: final wording after the legal review.]';
const CONTRACT: TemplateSeed = {
  type: 'contract',
  key: 'contract.service.standard',
  // A project's contract, naming Projects' milestone settings.
  part: 'projects',
  name: 'Service contract (draft, under legal review)',
  content: {
    serviceCode: 'general',
    title: 'Agreement for home improvement work',
    clauses: [
      {
        heading: 'Parties',
        body: `This agreement is between {{customer.name}} (the customer) and {{vendor.name}} (the contractor). {{brand.name}}, operated by {{brand.legal.name}} (CIN {{brand.legal.cin}}, PAN {{brand.legal.pan}}, GSTIN {{brand.legal.gstin}}; registered office {{brand.legal.address}}), is the platform and payment facilitator: it introduced the parties, provides this template and arranges the payments, and is not a party to the work. ${PENDING}`,
      },
      {
        heading: 'Scope of work',
        body: `The contractor will carry out the work in the quote annexed to this agreement, at {{site.address}}, and is responsible for it as the supplier. ${PENDING}`,
      },
      {
        heading: 'Price and payment',
        body: `The price is {{money quote.total}}, including GST. The customer pays each milestone into a hold with the authorised payment aggregator, arranged by {{brand.name}}, which never holds the money itself. A milestone is released to the contractor when the customer approves it, or {{settings.projects.milestones.auto_release_days}} days after the contractor marks it complete if the customer has raised no issue. ${PENDING}`,
      },
      {
        heading: 'Timeline',
        body: `Work starts on {{date plan.startDate}} and is planned to finish by {{date plan.completesOn}}, following the plan annexed. ${PENDING}`,
      },
      {
        heading: 'Changes',
        body: `A change to the scope or the price is proposed by the contractor and binds only once both parties sign the revised agreement, before the work it covers. ${PENDING}`,
      },
      {
        heading: 'Warranty',
        body: `The contractor warrants the workmanship for the period stated in the quote and is liable for defects in it. {{brand.name}} does not take on the contractor's obligations. ${PENDING}`,
      },
      {
        heading: 'Cancellation and disputes',
        body: `Either party may raise an issue with {{brand.name}}, which then holds any unreleased payment, looks at both sides and decides whether it is released or refunded. If the customer cancels, every paid milestone not yet released is refunded. Liability for the work remains between the customer and the contractor. ${PENDING}`,
      },
    ],
    annexures: ['quote', 'plan'],
  },
  variablesSchema: object({
    brand: object({
      name: str,
      legal: object({ name: str, address: str, pan: str, gstin: str, cin: str }),
    }),
    customer: object({ name: str }),
    vendor: object({ name: str }),
    site: object({ address: str }),
    quote: object({ total: MONEY }, ['total']),
    plan: object({ startDate: str, completesOn: str }, ['startDate', 'completesOn']),
  }),
  example: {
    brand: {
      name: brand.names.product,
      legal: {
        name: brand.legal.entityName,
        address: brand.legal.address,
        pan: brand.legal.pan,
        gstin: brand.legal.gstin,
        cin: brand.legal.cin,
      },
    },
    customer: { name: 'Priya Rao' },
    vendor: { name: 'Sharma Tiling Works' },
    site: { address: 'Flat 402, Lakeview Apartments, Bengaluru 560034' },
    quote: { total: { amountPaise: '14160000', currency: 'INR' } },
    plan: { startDate: '2026-11-02', completesOn: '2026-11-13' },
    // Preview only: a render reads the setting at its own date.
    settings: settingsVariable({ 'projects.milestones.auto_release_days': 7 }),
  },
};

type ItemSeed =
  | { kind: 'yes_no' | 'text' | 'signature'; key: string; label: string; required: boolean }
  | { kind: 'number'; key: string; label: string; required: boolean; unit: string }
  | { kind: 'photo'; key: string; label: string; required: boolean; minPhotos: number }
  | { kind: 'choice'; key: string; label: string; required: boolean; options: string[] };

const SITE: ItemSeed[] = [
  { kind: 'photo', key: 'site_photos', label: 'Photos of the area', required: true, minPhotos: 3 },
  {
    kind: 'yes_no',
    key: 'power_water',
    label: 'Power and water available on site',
    required: true,
  },
  { kind: 'text', key: 'access_notes', label: 'Access, parking and lift notes', required: false },
];
const checklist = (service: string, name: string, items: ItemSeed[]): TemplateSeed => ({
  type: 'checklist',
  key: `checklist.inspection.${service}`,
  name,
  content: {
    purpose: 'inspection',
    sections: [
      { title: 'Site', items: SITE },
      { title: 'Measurements and condition', items },
      // The customer signs on the inspector's device when present (field-mode.md F3).
      {
        title: 'Sign-off',
        items: [
          {
            kind: 'signature',
            key: 'customer_signature',
            label: 'Customer signature',
            required: false,
          },
        ],
      },
    ],
  },
  variablesSchema: { type: 'object', properties: { answers: { type: 'object' } } },
  example: {},
});

/**
 * A quality checklist (qc-snags-handover.md §3): yes/no points, each a pass or a fail when Ops
 * check the work; a contract's Exhibit A copies it. `snag` lists common snags for the customer.
 */
const qualityList = (
  purpose: 'qc' | 'handover' | 'snag' | 'safety',
  name: string,
  sections: { title: string; items: [key: string, label: string, required: boolean][] }[],
  variant = 'standard',
): TemplateSeed => ({
  type: 'checklist',
  key: `checklist.${purpose}.${variant}`,
  name,
  content: {
    purpose,
    sections: sections.map((section) => ({
      title: section.title,
      items: section.items.map(([key, label, required]) => ({
        kind: 'yes_no',
        key,
        label,
        required,
      })),
    })),
  },
  variablesSchema: { type: 'object', properties: { answers: { type: 'object' } } },
  example: {},
});

const macro = (
  key: string,
  name: string,
  reply: string,
  actions: Record<string, unknown>[],
): TemplateSeed => ({
  type: 'macro',
  key: `macro.${key}`,
  name,
  content: { title: name, reply, actions },
  variablesSchema: object({ customerName: str, orderRef: str }),
  example: { customerName: 'Priya', orderRef: 'ORD-2026-000123' },
});

const view = (key: string, title: string, filters: Record<string, string>): TemplateSeed => ({
  type: 'view',
  key: `view.${key}`,
  name: title,
  content: {
    title,
    resource: 'crm.leads',
    filters,
    sort: { field: 'firstResponseDueAt', direction: 'asc' },
    columns: ['name', 'phone', 'status', 'city', 'assignedTo', 'firstResponseDueAt'],
  },
  variablesSchema: { type: 'object' },
  example: {},
});

export const PLATFORM_DOCUMENT_SEEDS: TemplateSeed[] = [
  plan('tiling', 'Tiling: standard plan', [
    ['Site preparation and material delivery', 2000, 2],
    ['Floor tiling', 4000, 4],
    ['Wall tiling', 3000, 4],
    ['Grouting, cleaning and handover', 1000, 1],
  ]),
  plan('painting', 'Painting: standard plan', [
    ['Surface preparation and masking', 2500, 2],
    ['Putty and primer', 2500, 2],
    ['Two finish coats', 4000, 3],
    ['Touch-ups and handover', 1000, 1],
  ]),
  plan('waterproofing', 'Waterproofing: standard plan', [
    ['Surface preparation and repairs', 3000, 2],
    ['Membrane and protective screed', 5000, 3],
    ['Ponding test and handover', 2000, 2],
  ]),
  // Starting points Ops choose for a service or a project (milestone-plans.md §3).
  plan(
    'painting',
    'Painting: two halves',
    [
      ['Preparation, putty and primer', 5000, 4],
      ['Finish coats and handover', 5000, 4],
    ],
    'halves',
  ),
  plan(
    'tiling',
    'Tiling: three steps',
    [
      ['Material delivery and preparation', 3000, 2],
      ['Tiling', 5000, 7],
      ['Grouting, cleaning and handover', 2000, 2],
    ],
    'three-steps',
  ),
  CONTRACT,
  checklist('tiling', 'Inspection: tiling', [
    {
      kind: 'number',
      key: 'floor_area',
      label: 'Floor area to tile',
      required: true,
      unit: 'sq ft',
    },
    {
      kind: 'number',
      key: 'wall_area',
      label: 'Wall area to tile',
      required: false,
      unit: 'sq ft',
    },
    {
      kind: 'choice',
      key: 'old_tiles',
      label: 'Existing tiles',
      required: true,
      options: ['None', 'Remove', 'Tile over'],
    },
    { kind: 'yes_no', key: 'level_ok', label: 'Floor level within 3 mm per 2 m', required: true },
  ]),
  checklist('painting', 'Inspection: painting', [
    {
      kind: 'number',
      key: 'wall_area',
      label: 'Wall area to paint',
      required: true,
      unit: 'sq ft',
    },
    { kind: 'yes_no', key: 'dampness', label: 'Signs of damp or seepage', required: true },
    {
      kind: 'choice',
      key: 'finish',
      label: 'Finish wanted',
      required: true,
      options: ['Matt', 'Satin', 'Gloss', 'Textured'],
    },
  ]),
  checklist('waterproofing', 'Inspection: waterproofing', [
    { kind: 'number', key: 'area', label: 'Area to treat', required: true, unit: 'sq ft' },
    {
      kind: 'choice',
      key: 'surface',
      label: 'Surface',
      required: true,
      options: ['Terrace', 'Bathroom', 'Balcony', 'External wall'],
    },
    {
      kind: 'photo',
      key: 'leak_photos',
      label: 'Photos of leaks or damp',
      required: true,
      minPhotos: 2,
    },
  ]),
  // Exhibit A's defaults and the customer's common snags (qc-snags-handover.md §3, Q6).
  qualityList('qc', 'Quality check: standard', [
    {
      title: 'Workmanship',
      items: [
        ['scope_as_quoted', 'Work done as quoted, in every room on the quote', true],
        ['level_and_true', 'Surfaces level, straight and even', true],
        ['joints_and_edges', 'Joints, edges and corners neat and filled', true],
        ['materials_as_agreed', 'Materials match the quote’s specification', true],
      ],
    },
    {
      title: 'Finish and site',
      items: [
        ['no_damage', 'No damage to fittings, floors or walls nearby', true],
        ['clean_site', 'Site cleared of debris and left clean', true],
        ['safety', 'No loose wiring, sharp edges or trip hazards left', false],
      ],
    },
  ]),
  qualityList('handover', 'Handover checklist: standard', [
    {
      title: 'Walk-through with the customer',
      items: [
        ['all_work_done', 'All work on the contract is finished', true],
        ['fittings_work', 'Fittings, doors, taps and switches work', true],
        ['finish_clean', 'Finished surfaces clean, without marks or stains', true],
        ['site_clean', 'Site and common areas clean, debris removed', true],
      ],
    },
    {
      title: 'Handed over',
      items: [
        ['leftover_material', 'Leftover material handed over or taken away as agreed', false],
        ['care_guidance', 'Care and maintenance guidance given to the customer', true],
        ['warranty_explained', 'Warranty terms explained', true],
      ],
    },
  ]),
  qualityList('snag', 'Common snags', [
    {
      title: 'Common snags',
      items: [
        ['hollow_tiles', 'Hollow-sounding or loose tiles', false],
        ['uneven_grout', 'Uneven, cracked or missing grout', false],
        ['paint_patches', 'Patchy paint, drips or brush marks', false],
        ['stains', 'Stains or splashes on surfaces or fittings', false],
        ['leaks', 'Leaks or damp patches', false],
        ['chipped_edges', 'Chipped edges or corners', false],
        ['debris_left', 'Debris or material left behind', false],
      ],
    },
  ]),
  // Site safety starters (site-safety.md §6, FG-25): a business copies and adapts them as its own.
  qualityList(
    'safety',
    'Safety check: PPE',
    [
      {
        title: 'Personal protective equipment',
        items: [
          ['helmets', 'Everyone on site wears a helmet', true],
          ['footwear', 'Safety footwear worn', true],
          ['gloves', 'Gloves for handling material and tools', true],
          ['eye_protection', 'Eye protection for cutting, grinding and chipping', true],
          ['harness', 'Harness worn and tied off when working at height', true],
          ['hi_vis', 'High-visibility vests near vehicles and machines', false],
        ],
      },
    ],
    'ppe',
  ),
  qualityList(
    'safety',
    'Safety check: scaffolding',
    [
      {
        title: 'Scaffolding',
        items: [
          ['base_plates', 'Standards on base plates and sole boards on firm ground', true],
          ['bracing', 'Ledgers, transoms and bracing complete and tight', true],
          ['platforms', 'Working platforms fully boarded, no gaps or loose boards', true],
          ['guardrails', 'Guardrails and toe boards on every open side', true],
          ['access', 'Ladder access secured and extending above the platform', true],
          ['tag', 'Inspection tag current', false],
        ],
      },
    ],
    'scaffolding',
  ),
  qualityList(
    'safety',
    'Safety check: electrical',
    [
      {
        title: 'Temporary electrics',
        items: [
          ['rccb', 'Supply through an RCCB that trips when tested', true],
          ['cables', 'Cables undamaged, off the floor in wet areas', true],
          ['plugs', 'Industrial plugs and sockets, no bare wires in sockets', true],
          ['tools', 'Power tools with intact casings and leads', true],
          ['lighting', 'Site lighting guarded and secured', false],
          ['isolation', 'Isolation and lock-off before work on circuits', true],
        ],
      },
    ],
    'electrical',
  ),
  macro(
    'refund.damaged_material',
    'Refund for damaged material',
    'Hi {{customerName}}, we are sorry the material for {{orderRef}} arrived damaged. We have started a refund to your original payment method.',
    [{ kind: 'refund', reasonCode: 'damaged_in_transit' }],
  ),
  macro(
    'reschedule.vendor_unavailable',
    'Reschedule: contractor unavailable',
    'Hi {{customerName}}, the contractor for {{orderRef}} cannot make the planned time. Please choose a new slot from your booking page.',
    [{ kind: 'reschedule' }],
  ),
  macro(
    'escalate.payment_issue',
    'Escalate a payment issue',
    'Hi {{customerName}}, we have passed your payment question about {{orderRef}} to our finance team, who will reply within one working day.',
    [{ kind: 'escalate', team: 'finance' }],
  ),
  view('crm.unanswered', 'Leads waiting for a first response', { overdue: 'true' }),
  view('crm.follow_ups_due', 'Follow-ups due', { followUpDue: 'true' }),
];
