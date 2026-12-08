// The lists core-api cuts at a fixed length (newest first, with no further page): a customer with
// more than that sees only the newest, so the page says so when a list is full. The numbers are
// core-api's (services/core-api: checkouts.listForCustomer, projects service.listForCustomer,
// quick-jobs.listForCustomer); a change there is a change here.
export const LIST_CAP = {
  checkouts: 100,
  projects: 50,
  quickJobs: 100,
} as const;

/** Whether a list came back as long as its cap, so older ones may be missing. */
export const isFull = (count: number, cap: number): boolean => count >= cap;
