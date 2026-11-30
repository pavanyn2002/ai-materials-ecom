// The support desk's AI assists (docs/design/ai-assists-ops.md §6): a ticket's summary and a
// suggested reply, both for staff to read or edit. Inputs are the ticket as staff see it; the
// gateway removes contact details before any call (G2).
import { definePrompt } from '@platform/ai';
import { z } from 'zod';

/** The newest entries a prompt sees, and how much of each. */
export const AI_TIMELINE_ENTRIES = 40;
const ENTRY_CHARS = 1_000;

export interface TicketForAi {
  kind: string;
  channel: string;
  status: string;
  subject: string;
  /** Which links it has (`project`, `milestone`, `quick job`, `order`, `hold`), never their ids. */
  links: readonly string[];
  /** Oldest first. */
  timeline: readonly {
    kind: string;
    /** `customer`, `staff` or `system`. */
    who: string;
    visibility: 'customer' | 'internal';
    body: string | null;
    at: Date;
  }[];
}

const istTime = (at: Date) =>
  `${new Date(at.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ')} IST`;

function ticketParts(ticket: TicketForAi, withInternal: boolean) {
  const facts = [
    `Kind: ${ticket.kind}`,
    `Channel: ${ticket.channel}`,
    `Status: ${ticket.status}`,
    `Subject: ${ticket.subject}`,
    `Linked to: ${ticket.links.length ? ticket.links.join(', ') : 'nothing'}`,
  ].join('\n');
  const lines = ticket.timeline
    .filter((e) => withInternal || e.visibility === 'customer')
    .map((e) => {
      const words = (e.body ?? '').slice(0, ENTRY_CHARS);
      const note = e.visibility === 'internal' ? ' (internal note, not seen by the customer)' : '';
      return `[${istTime(e.at)}] ${e.who}, ${e.kind}${note}: ${words || '(no words)'}`;
    });
  return [
    { kind: 'text' as const, label: 'ticket', text: facts },
    { kind: 'text' as const, label: 'timeline', text: lines.join('\n') || '(empty)' },
  ];
}

const SAMPLE: TicketForAi = {
  kind: 'complaint',
  channel: 'web',
  status: 'open',
  subject: 'Tiles delivered broken',
  links: ['order'],
  timeline: [
    {
      kind: 'customer_message',
      who: 'customer',
      visibility: 'customer',
      body: 'Three boxes arrived cracked. Call me on 98450 12345 or mail meera.k@example.in. PAN ABCPK1234L if you need it.',
      at: new Date('2026-10-17T05:30:00.000Z'),
    },
    {
      kind: 'note',
      who: 'staff',
      visibility: 'internal',
      body: 'Seller says the carrier dropped the pallet.',
      at: new Date('2026-10-17T07:00:00.000Z'),
    },
  ],
};

export const TICKET_SUMMARY_PROMPT = definePrompt({
  purpose: 'ticket_summary',
  version: '2026-10-18.1',
  description: 'Support: a summary of a ticket and a next step',
  effort: 'low',
  maxTokens: 2_000,
  defaultDailyQuota: 2_000,
  system: [
    'You summarise a customer support ticket of a home-improvement platform for its support staff.',
    'Write plain English in short sentences. Say what the ticket is about, what the customer wants, what is still unanswered or unresolved, and one next step a staff member can take.',
    'Internal notes are for staff only; you may use them. Do not state amounts, dates or promises that are not in the timeline.',
  ].join('\n'),
  render: (ticket: TicketForAi) => ticketParts(ticket, true),
  output: z.object({
    summary: z.string().min(1).max(600),
    customerWants: z.string().min(1).max(300),
    openQuestions: z.array(z.string().min(1).max(200)).max(5),
    nextStep: z.string().min(1).max(300),
  }),
  mock: (ticket) => ({
    summary: `A ${ticket.kind} about "${ticket.subject}" with ${ticket.timeline.length} ${ticket.timeline.length === 1 ? 'entry' : 'entries'}.`,
    customerWants: 'An answer about their ticket.',
    openQuestions: [],
    nextStep: 'Reply to the customer with what happens next.',
  }),
  sample: SAMPLE,
});

export const TICKET_REPLY_PROMPT = definePrompt({
  purpose: 'ticket_reply',
  version: '2026-10-18.1',
  description: 'Support: a suggested reply to the customer',
  effort: 'medium',
  maxTokens: 3_000,
  defaultDailyQuota: 2_000,
  system: [
    'You draft the next reply a support staff member of a home-improvement platform will send to the customer on this ticket. The staff member reads and edits it before sending.',
    'Write in plain, warm, professional English, addressed to the customer, in at most a few short paragraphs. Answer what the customer last asked when the timeline holds the answer; otherwise say what happens next.',
    'Never promise refunds, amounts, dates or outcomes that the timeline does not already state. Never mention internal notes or that a draft was written by AI. Do not add a signature.',
  ].join('\n'),
  render: (ticket: TicketForAi) => ticketParts(ticket, true),
  output: z.object({ reply: z.string().min(1).max(2_000) }),
  mock: (ticket) => ({
    reply: `Thank you for writing about "${ticket.subject}". We are looking into it and will update you here.`,
  }),
  sample: SAMPLE,
});
