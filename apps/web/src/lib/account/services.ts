// The catalogue's services, by code, for naming projects and offering them in a new request.
// Public data, cached like the content pages.
import 'server-only';
import { createCoreApiClient } from '@platform/contracts/clients/core-api';
import { env } from '../config';
import { forwardedFor } from '../forwarded';

export interface ServiceOption {
  code: string;
  name: string;
  /** Its line of work; an `interiors` request carries the customer's style (style-quiz.md ST6). */
  trade: string;
}

export async function services(): Promise<ServiceOption[]> {
  try {
    const { data } = await createCoreApiClient({
      baseUrl: env().CORE_API_URL,
      getForwardedFor: forwardedFor,
    }).GET('/v1/catalogue/services');
    return (data?.services ?? []).map((s) => ({ code: s.code, name: s.name, trade: s.trade }));
  } catch {
    // Names fall back to the code; a request form without services says so.
    return [];
  }
}

export async function serviceNames(): Promise<Map<string, string>> {
  return new Map((await services()).map((s) => [s.code, s.name]));
}
