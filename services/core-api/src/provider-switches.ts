// The providers' switches (docs/design/adaptability.md §8): a kind's instances over the
// environment's default, read by every module's wiring. Apart from providers-wiring.ts, which
// reads the release's adapters, so that a product's builder (editions.md §4.2) never reaches the
// registries.
import type { AiProvider, Transcription } from '@platform/ai';
import { type ProviderSet, staticProviderSet, switchingProvider } from '@platform/kernel/providers';
import { type GstServices, unavailableGstServices } from './modules/gst';
import { type VideoMeetings, VideoUnavailableError } from './modules/scheduling';
import type { CoreApiDeps } from './app';

/** The provider's name, for a kind whose webhooks name the environment's default by it. */
export const named = (provider: { name: string }) => provider.name;

/**
 * A kind's providers (adaptability.md §8): the register's instances over the environment's
 * default, or the default alone where no instances run (tests, and deployments with none).
 */
export function providerSet<P>(
  deps: Pick<CoreApiDeps, 'providers'>,
  kind: string,
  fallback: P | undefined,
  nameOf?: (provider: P) => string,
): ProviderSet<P> {
  const instances = deps.providers?.instances;
  return instances
    ? instances.set(kind, fallback, nameOf)
    : staticProviderSet(kind, fallback, nameOf);
}

/**
 * A kind whose calls leave nothing in flight to pin (look-ups, drafts, transcripts, meetings):
 * each call goes to the instance taking new work at the time; the default itself where none run.
 */
export function switching<P extends object>(
  deps: Pick<CoreApiDeps, 'providers'>,
  kind: string,
  fallback: P,
  unavailable: P,
): P {
  return deps.providers?.instances
    ? switchingProvider(providerSet(deps, kind, fallback), unavailable)
    : fallback;
}

export const videoDown = async (): Promise<never> => {
  throw new VideoUnavailableError();
};

/** While a video instance meant to take new meetings cannot (its secret is missing). */
export const UNAVAILABLE_VIDEO: VideoMeetings = {
  create: videoDown,
  update: videoDown,
  cancel: videoDown,
};

export const UNAVAILABLE_AI: AiProvider = {
  name: 'unavailable',
  complete: () => Promise.reject(new Error('No AI provider instance can take this now.')),
};

export const UNAVAILABLE_TRANSCRIPTION: Transcription = {
  name: 'unavailable',
  transcribe: () => Promise.reject(new Error('No speech-to-text instance can take this now.')),
};

/** Video meetings for new bookings (scheduling.md): the instance taking new work. */
export const videoOf = (
  deps: Pick<CoreApiDeps, 'video'> & Partial<Pick<CoreApiDeps, 'providers'>>,
) => switching(deps, 'video', deps.video, UNAVAILABLE_VIDEO);

/** GSTIN look-ups and sellers' e-way bills (gst-services.md); unset: unavailable. */
export const gstOf = (deps: Pick<CoreApiDeps, 'providers' | 'gst'>): GstServices | undefined =>
  deps.gst && switching(deps, 'gst_lookup', deps.gst, unavailableGstServices());
