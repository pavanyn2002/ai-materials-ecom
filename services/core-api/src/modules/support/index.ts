// Support desk public API (docs/design/support.md). Other modules reach it only through what is
// exported here.
export * from './rules';
export * from './settings';
export { supportTicketEntries, supportTickets, type Ticket, type TicketEntry } from './schema';
export { TICKET_REPLY_PROMPT, TICKET_SUMMARY_PROMPT } from './ai-prompts';
export { createSupport, type Support, type SupportPorts } from './service';
export { registerSupportRoutes } from './routes';
// Its part in a person's data rights (docs/design/data-rights.md §6).
export { supportPersonalData } from './personal-data';
