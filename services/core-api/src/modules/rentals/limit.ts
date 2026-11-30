// A person's rental writes an hour (docs/design/equipment-rental.md §4), in force at the request.
import type { FastifyRequest } from '@platform/http';
import type { SettingsReader } from '../settings';
import { RENTALS_WRITES_PER_HOUR } from './settings';

export interface WriteLimit {
  max: () => number;
  timeWindow: string;
  keyGenerator: (request: FastifyRequest) => string;
}

export const writeLimit = (settings: SettingsReader): WriteLimit => ({
  max: () => settings.at(RENTALS_WRITES_PER_HOUR),
  timeWindow: '1 hour',
  keyGenerator: (request) => {
    const principal = request.principal as { userId?: string } | null;
    return principal?.userId ? `rentals:${principal.userId}` : request.ip;
  },
});
