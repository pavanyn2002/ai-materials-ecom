// Speech to text (docs/design/ai-quote-drafts.md §6, R2 plan procurement "Speech to text"): a
// vendor's voice note in, its words out. Production's provider is Amazon Transcribe (en-IN, hi-IN),
// a follow-up (Q3); locally and in CI the mock answers the same text for the same bytes.

/** The audio a voice note may be (media.md `voice_note`). */
export const AUDIO_TYPES = [
  'audio/webm',
  'audio/mp4',
  'audio/mpeg',
  'audio/ogg',
  'audio/wav',
] as const;
export type AudioType = (typeof AUDIO_TYPES)[number];

/** The languages Indian vendors speak in their notes, most likely first. */
export type TranscriptLanguage = 'en-IN' | 'hi-IN';

export interface TranscriptionRequest {
  audio: Uint8Array;
  contentType: AudioType;
  languages: readonly TranscriptLanguage[];
}

export interface Transcript {
  /** The words heard; may name people, so never logged. */
  text: string;
  language: TranscriptLanguage;
}

export interface Transcription {
  /** `mock`, or the production provider's name, for logs. */
  readonly name: string;
  /** Throws when the provider is down or cannot read the audio; the caller goes on without it. */
  transcribe(request: TranscriptionRequest): Promise<Transcript>;
}

/** What the mock keeps of a request: never the audio, which is a person's voice. */
export interface TranscriptionAsked {
  sizeBytes: number;
  contentType: AudioType;
  languages: readonly TranscriptLanguage[];
}

export interface MockTranscription extends Transcription {
  /** What it was asked, newest last: sizes, types and languages, never the audio. */
  readonly requests: readonly TranscriptionAsked[];
  /** The next `times` calls fail. */
  inject(fault: 'fail', times?: number): void;
  reset(): void;
}

/** A test file says what the mock should hear: the text after this marker, to a NUL or newline. */
export const MOCK_TRANSCRIPT_MARKER = 'transcript:';
/** The longest transcript the mock answers. */
const MOCK_MAX_CHARS = 2_000;

/** A byte as lower case when it is an ASCII capital letter. */
const lower = (byte: number) => (byte >= 0x41 && byte <= 0x5a ? byte | 0x20 : byte);

/** The bytes' text after the marker (any case), printable ASCII only, or null. */
export function markedTranscript(audio: Uint8Array): string | null {
  const marker = [...MOCK_TRANSCRIPT_MARKER].map((c) => c.charCodeAt(0));
  for (let i = 0; i + marker.length <= audio.length; i += 1) {
    if (!marker.every((code, j) => lower(audio[i + j]!) === code)) continue;
    let text = '';
    for (let k = i + marker.length; k < audio.length && text.length < MOCK_MAX_CHARS; k += 1) {
      const byte = audio[k]!;
      if (byte === 0 || byte === 0x0a || byte === 0x0d) break;
      if (byte >= 0x20 && byte < 0x7f) text += String.fromCharCode(byte);
    }
    return text.trim() || null;
  }
  return null;
}

export function mockTranscription(): MockTranscription {
  const requests: TranscriptionAsked[] = [];
  let failures = 0;
  return {
    name: 'mock',
    get requests() {
      return requests;
    },
    inject(_fault, times = 1) {
      failures += times;
    },
    reset() {
      requests.length = 0;
      failures = 0;
    },
    async transcribe(request) {
      requests.push({
        sizeBytes: request.audio.byteLength,
        contentType: request.contentType,
        languages: [...request.languages],
      });
      if (failures > 0) {
        failures -= 1;
        throw new Error('mock transcription failure');
      }
      const text =
        markedTranscript(request.audio) ??
        `A voice note of ${request.audio.length} bytes about the work on site.`;
      return { text, language: request.languages[0] ?? 'en-IN' };
    },
  };
}
