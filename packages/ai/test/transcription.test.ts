// The transcription mock (docs/design/ai-quote-drafts.md §6, §8) and the mock provider's scripted
// answers, which the quote-draft tests use to make a model name what does not exist.
import { describe, expect, it } from 'vitest';
import {
  AUDIO_TYPES,
  markedTranscript,
  mockAiProvider,
  mockTranscription,
  type AiProviderRequest,
} from '../src';

const bytes = (text: string) => new TextEncoder().encode(text);

const request = (mock: () => unknown): AiProviderRequest => ({
  purpose: 'test_summary',
  system: 'Summarise.',
  parts: [],
  jsonSchema: {},
  maxTokens: 100,
  effort: 'low',
  mock,
});

describe('markedTranscript', () => {
  it('reads the text after the marker, in any case, to the end of the line', () => {
    const audio = new Uint8Array([
      ...bytes('RIFF....WAVEdata'),
      0,
      ...bytes('Transcript:  Retile the kitchen floor, 120 sq ft.\nrest'),
    ]);
    expect(markedTranscript(audio)).toBe('Retile the kitchen floor, 120 sq ft.');
  });

  it('keeps printable ASCII only and stops at a NUL', () => {
    const audio = new Uint8Array([...bytes('transcript:ab'), 0x07, 0xff, ...bytes('c'), 0, 0x41]);
    expect(markedTranscript(audio)).toBe('abc');
  });

  it('is null without the marker, or with nothing after it', () => {
    expect(markedTranscript(bytes('no words here'))).toBeNull();
    expect(markedTranscript(bytes('transcript:   '))).toBeNull();
    expect(markedTranscript(new Uint8Array())).toBeNull();
  });

  it('caps a long transcript', () => {
    const audio = bytes(`transcript:${'a'.repeat(5_000)}`);
    expect(markedTranscript(audio)).toHaveLength(2_000);
  });
});

describe('mockTranscription', () => {
  it('answers the same text for the same bytes, in the first language asked', async () => {
    const mock = mockTranscription();
    const audio = bytes('OggS transcript:Paint two bedrooms');
    const first = await mock.transcribe({
      audio,
      contentType: 'audio/ogg',
      languages: ['hi-IN', 'en-IN'],
    });
    const second = await mock.transcribe({
      audio,
      contentType: 'audio/ogg',
      languages: ['hi-IN', 'en-IN'],
    });
    expect(first).toEqual({ text: 'Paint two bedrooms', language: 'hi-IN' });
    expect(second).toEqual(first);
    expect(mock.name).toBe('mock');
    // Only what was asked, never the audio itself.
    expect(mock.requests).toEqual([
      { sizeBytes: audio.byteLength, contentType: 'audio/ogg', languages: ['hi-IN', 'en-IN'] },
      { sizeBytes: audio.byteLength, contentType: 'audio/ogg', languages: ['hi-IN', 'en-IN'] },
    ]);
    expect(JSON.stringify(mock.requests)).not.toContain('Paint');
  });

  it('falls back to a sentence naming the size, and English by default', async () => {
    const mock = mockTranscription();
    const answer = await mock.transcribe({
      audio: new Uint8Array(42),
      contentType: 'audio/webm',
      languages: [],
    });
    expect(answer.text).toBe('A voice note of 42 bytes about the work on site.');
    expect(answer.language).toBe('en-IN');
  });

  it('fails the injected number of times, then answers; reset forgets', async () => {
    const mock = mockTranscription();
    const input = { audio: bytes('x'), contentType: 'audio/mpeg' as const, languages: [] };
    mock.inject('fail', 2);
    await expect(mock.transcribe(input)).rejects.toThrow('mock transcription failure');
    await expect(mock.transcribe(input)).rejects.toThrow();
    await expect(mock.transcribe(input)).resolves.toMatchObject({ language: 'en-IN' });
    mock.inject('fail');
    mock.reset();
    expect(mock.requests).toHaveLength(0);
    await expect(mock.transcribe(input)).resolves.toBeDefined();
  });

  it('lists the audio a voice note may be', () => {
    expect(AUDIO_TYPES).toEqual([
      'audio/webm',
      'audio/mp4',
      'audio/mpeg',
      'audio/ogg',
      'audio/wav',
    ]);
  });
});

describe('mockAiProvider scripted answers', () => {
  it('answers a scripted output for the next calls, then the prompt’s mock', async () => {
    const provider = mockAiProvider();
    provider.answer({ summary: 'scripted' }, 2);
    const ask = () => provider.complete(request(() => ({ summary: 'from the mock' })));
    expect(JSON.parse((await ask()).text)).toEqual({ summary: 'scripted' });
    expect(JSON.parse((await ask()).text)).toEqual({ summary: 'scripted' });
    expect(JSON.parse((await ask()).text)).toEqual({ summary: 'from the mock' });
  });

  it('takes faults and scripted answers in turn; reset clears both', async () => {
    const provider = mockAiProvider();
    provider.inject('refuse');
    provider.answer({ summary: 'after the refusal' });
    const ask = () => provider.complete(request(() => ({ summary: 'mock' })));
    expect((await ask()).stop).toBe('refusal');
    expect(JSON.parse((await ask()).text)).toEqual({ summary: 'after the refusal' });
    provider.answer({ summary: 'forgotten' });
    provider.reset();
    expect(JSON.parse((await ask()).text)).toEqual({ summary: 'mock' });
  });
});
