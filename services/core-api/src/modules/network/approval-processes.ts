// Network's approval processes (docs/design/adaptability.md §6.2, D-ADAPT-10): the coded approver
// decides first, as today, and SVC-8's second person stays whatever a policy says.
import { defineApprovalProcess } from '../customise';

/** Ops approve a vendor's application: it becomes verified and may take work (network.md §3). */
export const VENDOR_ACTIVATE = defineApprovalProcess({
  process: 'network.vendor.activate',
  label: 'Vendor approval',
  help: 'A vendor’s application approved by Ops: the business may take work.',
  subjectType: 'network_party',
  transition: 'in_review → verified',
  codedApprover: 'network:manage',
  floors: [
    'Whoever created or submitted the application never approves it, nor decides any step.',
    'The PAN, GSTIN and background checks must pass; a PAN name mismatch needs an override.',
  ],
  facts: ['city', 'trade', 'custom'],
  customRecordType: 'network_parties',
});

/** Ops approve a seller to sell in a category (seller-hub.md §3). */
export const SELLER_CATEGORY_APPROVE = defineApprovalProcess({
  process: 'network.seller_category.approve',
  label: 'Seller category approval',
  help: 'A seller approved to list products in a category and those below it.',
  subjectType: 'network_seller_category',
  transition: 'requested → approved',
  codedApprover: 'network:manage',
  floors: [],
  facts: [],
});

export const NETWORK_APPROVAL_PROCESSES = [VENDOR_ACTIVATE, SELLER_CATEGORY_APPROVE];
