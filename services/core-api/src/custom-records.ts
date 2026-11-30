// The records that take custom fields (docs/design/adaptability.md §6.1, D-ADAPT-9; R3-24): one line
// per core-api table with a `custom` jsonb column (its migration adds the column, its GIN index and
// its CHECK). R3-22 added `enquiries` and `enquiry_offerings`, with the column in their own
// migration (0141). Never a money or tax table (A4): `customFieldKind` refuses to start with
// one. TP-20 adds each record's customer cut-off (`customerEditStates`); records without one take
// the customer's changes in any state, as before. Wired here, beside app.ts, so the customise module imports no other module.
import { PROJECT_STATUSES, QUICK_JOB_STATUSES } from '@platform/contracts/statuses';
import type { CustomRecordType } from './modules/customise';
import { LEAD_STATUSES } from './modules/crm';
import { TICKET_STATUSES } from './modules/support';
import { MATERIALS, PROJECTS } from './editions/load';
import { MATERIALS_OFF_REGISTRY } from './editions/materials-off';
import { PROJECTS_OFF_REGISTRY } from './editions/projects-off';

/** network.md §3: a business's review states (`PartyStatus`). */
const PARTY_STATUSES = ['draft', 'in_review', 'verified', 'rejected', 'suspended'] as const;

export const CUSTOM_RECORDS: readonly CustomRecordType[] = [
  {
    name: 'projects',
    label: 'Projects',
    idColumn: 'id',
    stateColumn: 'status',
    states: PROJECT_STATUSES,
    serviceColumn: 'service_code',
    placeColumns: { city: 'city', pincode: 'pincode' },
    subjectColumn: 'customer_id',
    customerColumn: 'customer_id',
    vendorOrgColumn: 'vendor_org_id',
    // A vendor's project screens (routes-vendor.ts): read, and quote.
    vendorRead: 'org:projects:read',
    vendorWrite: 'org:projects:quote',
    vendorStates: null,
    // TP-20 (G8): the customer changes their answers until the contract; then the quote and the
    // contract rest on them, and a change goes through a revision request (TP-08) or Ops.
    customerEditStates: ['requested', 'inspected', 'shortlisted', 'quoting'],
    staffRead: 'projects:read',
    staffWrite: 'projects:manage',
  },
  {
    name: 'quick_jobs',
    label: 'Quick jobs',
    idColumn: 'id',
    stateColumn: 'status',
    states: QUICK_JOB_STATUSES,
    serviceColumn: 'service_code',
    placeColumns: { city: 'city', pincode: 'pincode' },
    subjectColumn: 'customer_id',
    customerColumn: 'customer_id',
    vendorOrgColumn: 'vendor_org_id',
    // A vendor's quick jobs (routes-quick-jobs.ts): read, and manage.
    vendorRead: 'org:projects:read',
    vendorWrite: 'org:projects:manage',
    vendorStates: null,
    // TP-20 (G8): until the professional accepts the job; they plan the visit on the answers.
    customerEditStates: ['pending_payment', 'unscheduled', 'paid', 'assigned'],
    staffRead: 'projects:read',
    staffWrite: 'projects:manage',
  },
  {
    // Presales: the person is the lead's account once an agent books for them (crm.md §11);
    // leads are staff's, so no customer or vendor sees their fields.
    name: 'crm_leads',
    label: 'Leads',
    idColumn: 'id',
    stateColumn: 'status',
    states: LEAD_STATUSES,
    serviceColumn: 'service_code',
    placeColumns: null,
    subjectColumn: 'user_id',
    customerColumn: null,
    vendorOrgColumn: null,
    vendorRead: null,
    vendorWrite: null,
    vendorStates: null,
    staffRead: 'crm:read',
    staffWrite: 'crm:manage',
  },
  {
    name: 'support_tickets',
    label: 'Support tickets',
    idColumn: 'id',
    stateColumn: 'status',
    states: TICKET_STATUSES,
    serviceColumn: null,
    placeColumns: null,
    subjectColumn: 'customer_id',
    customerColumn: 'customer_id',
    vendorOrgColumn: null,
    vendorRead: null,
    vendorWrite: null,
    vendorStates: null,
    staffRead: 'support:read',
    staffWrite: 'support:manage',
  },
  {
    // A business (vendor, seller or trade buyer): its own members are its "vendor" audience; the
    // person who registered it is the subject of its personal fields (an assumption: data-rights.md
    // Q9 treats businesses as organisations' data).
    name: 'network_parties',
    label: 'Businesses',
    idColumn: 'org_id',
    stateColumn: 'status',
    states: PARTY_STATUSES,
    serviceColumn: null,
    placeColumns: null,
    subjectColumn: 'created_by',
    customerColumn: null,
    vendorOrgColumn: 'org_id',
    // The business's own profile (network routes): read, and manage.
    vendorRead: 'org:network:read',
    vendorWrite: 'org:network:manage',
    vendorStates: null,
    staffRead: 'network:read',
    staffWrite: 'network:manage',
  },
  // Materials' records (materials orders), then Projects' (enquiries and offerings): each
  // product's builder lists its own (editions.md §4.2).
  ...(MATERIALS.builder?.registry ?? MATERIALS_OFF_REGISTRY).customRecords,
  ...(PROJECTS.builder?.registry ?? PROJECTS_OFF_REGISTRY).customRecords,
];
