// The `fetch` the server-side readers take (Next.js' own, or a test's), with Next's cache options.
export type Fetch = (input: string, init?: RequestInit & { next?: unknown }) => Promise<Response>;
