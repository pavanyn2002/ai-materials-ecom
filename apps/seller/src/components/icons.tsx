// Line icons drawn for Seller Hub (24 px grid, 1.75 stroke): the objects of a supplier's day, a
// box, a shelf, a ledger. Decorative unless given a label; status always has a word beside it
// (ui-direction.md §4).
import type { ReactNode } from 'react';

function Icon({ children, label }: { children: ReactNode; label?: string | undefined }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {children}
    </svg>
  );
}

type P = { label?: string };

/** A tile beside a ledger's rows: the Seller Hub mark. */
export const LedgerMark = ({ label }: P) => (
  <Icon label={label}>
    <rect x="3" y="3" width="8" height="8" rx="1" fill="currentColor" stroke="none" />
    <path d="M14 4.5h7M14 9h5M3 15h18M3 19.5h13" />
  </Icon>
);
export const OverviewIcon = ({ label }: P) => (
  <Icon label={label}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 9h18M8 9v11" />
  </Icon>
);
/** Columns rising from a ledger rule: how shoppers meet the seller's products (insights). */
export const InsightIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M3.5 20.5h17" />
    <path d="M7 17v-4.5M12 17V7.5M17 17v-7" />
  </Icon>
);
export const BoxIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z" />
    <path d="m3 7.5 9 4.5 9-4.5M12 12v9" />
  </Icon>
);
export const UploadIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M6 3h9l4 4v14H6z" />
    <path d="M15 3v4h4M12.5 18v-7M9.5 14l3-3 3 3" />
  </Icon>
);
/** A sheet with a plus: a product proposed for the catalogue. */
export const ProposalIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M6 3h9l4 4v14H6z" />
    <path d="M15 3v4h4M12.5 11v6M9.5 14h6" />
  </Icon>
);
export const MeterIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M4 18a8 8 0 1 1 16 0" />
    <path d="m12 18 4-6M8 18h8" />
  </Icon>
);
export const StoreIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M4 10v10h16V10M3 10l2-6h14l2 6z" />
    <path d="M10 20v-5h4v5" />
  </Icon>
);
export const PinIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
    <circle cx="12" cy="9.5" r="2.5" />
  </Icon>
);
export const ShelfIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M3 4v17M21 4v17M3 9h18M3 15h18" />
    <rect x="6" y="5" width="4" height="4" />
    <rect x="13" y="11" width="5" height="4" />
  </Icon>
);
export const CheckIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);
export const AlertIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M12 3 2.5 20h19z" />
    <path d="M12 10v4M12 17.5v.01" />
  </Icon>
);
export const ClockIcon = ({ label }: P) => (
  <Icon label={label}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Icon>
);
/** A tray with a message in it: the inbox (TP-17). */
export const InboxIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M4 13 6.5 5h11L20 13v5.5H4z" />
    <path d="M4 13h4.5l1 2h5l1-2H20" />
  </Icon>
);
export const HandIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M8 12V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V6a1.5 1.5 0 0 1 3 0v7c0 4-2.5 7-6 7-2.6 0-4-1.4-5.5-3.6L3.8 14a1.5 1.5 0 0 1 2.5-1.6L8 14.5" />
  </Icon>
);
export const ShieldIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M12 3 4.5 6v6c0 4.4 3.2 7.8 7.5 9 4.3-1.2 7.5-4.6 7.5-9V6z" />
    <path d="M12 8v5M12 16v.01" />
  </Icon>
);
/** A buyer with a plus beside them: the seller's own buyers, invited (supplier-invites.md). */
export const InviteIcon = ({ label }: P) => (
  <Icon label={label}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20c.6-3.6 3.3-5.5 6.5-5.5s5.9 1.9 6.5 5.5M18.5 8v6M15.5 11h6" />
  </Icon>
);
export const DownloadIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 20h14" />
  </Icon>
);

/** An order slip: the day's orders. */
export const OrdersIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
    <path d="M9 8h6M9 12h6M9 16h3" />
  </Icon>
);
/** A box coming back: returns and claims. */
export const ReturnIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h11a5 5 0 0 1 0 10h-3" />
  </Icon>
);
/** Notes going to a bank: the seller's payouts. */
export const PayoutIcon = ({ label }: P) => (
  <Icon label={label}>
    <rect x="3" y="6" width="18" height="12" rx="1.5" />
    <circle cx="12" cy="12" r="2.5" />
    <path d="M6.5 9.5v5M17.5 9.5v5" />
  </Icon>
);
/** A return with a percentage on it: GST reports. */
export const TaxIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M6 3h9l3 3v15H6z" />
    <path d="m9.5 16 5-6" />
    <circle cx="10" cy="10.5" r="0.75" fill="currentColor" />
    <circle cx="14" cy="15.5" r="0.75" fill="currentColor" />
  </Icon>
);
/** A price tag: the seller's own promotions (seller-promotions.md §6). */
export const TagIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M3 12V4h8l10 10-8 8z" />
    <circle cx="7.5" cy="8.5" r="1.25" fill="currentColor" stroke="none" />
  </Icon>
);
/** A loudhailer: the seller's sponsored ads (sponsored-placement.md §7). */
export const MegaphoneIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M3 10v4h3l8 5V5L6 10z" />
    <path d="M17 9a4 4 0 0 1 0 6M6 14l1.5 5h3L9 14" />
  </Icon>
);
/** Two plugs meeting: the seller's own systems joined to the shop (API, webhooks, Tally). */
export const PlugIcon = ({ label }: P) => (
  <Icon label={label}>
    <path d="M7 3v4M11 3v4M5 7h8v3a4 4 0 0 1-8 0V7zM9 14v3a4 4 0 0 0 4 4h2" />
    <path d="M15 17h4M17 15v4" />
  </Icon>
);
/** An empty shelf: what is drawn where nothing is listed yet. */
export const EmptyShelf = () => (
  <svg className="h-20 w-30 shrink-0 text-clay" viewBox="0 0 120 80" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M10 8v66M110 8v66M10 30h100M10 54h100" />
      <rect x="20" y="40" width="16" height="14" strokeDasharray="3 3" />
      <rect x="44" y="16" width="22" height="14" strokeDasharray="3 3" />
    </g>
    <rect x="76" y="38" width="20" height="16" rx="1.5" fill="currentColor" opacity="0.18" />
  </svg>
);
