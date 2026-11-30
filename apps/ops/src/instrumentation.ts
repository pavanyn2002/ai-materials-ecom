// Next.js instrumentation (R0-13): server-side errors from pages, actions and route handlers go
// to Sentry when SENTRY_DSN is set, tagged with the deployed release. The literal runtime check
// lets Next leave the Node-only module out of the edge bundle.
import type { Instrumentation } from 'next';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') await import('./sentry-node');
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { capture } = await import('./sentry-node');
    // The path without its query (R1-52 APP-11): search's `?q=` carries phone numbers and emails.
    const path = request.path.split('?', 1)[0];
    capture(error, { path, method: request.method, routePath: context.routePath });
  }
};
