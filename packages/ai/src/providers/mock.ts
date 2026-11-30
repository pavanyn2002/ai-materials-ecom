// The provider for local development and CI (T7): no network, the same answer for the same input.
// Tests can make the next calls fail, refuse, answer outside the schema or answer what they script.

import type { AiProvider, AiProviderRequest, AiProviderResponse } from '../types';

export type MockFault = 'fail' | 'refuse' | 'invalid' | 'truncate';

export interface MockAiProvider extends AiProvider {
  /** The requests it was sent, newest last (tests inspect what reached the "provider"). */
  readonly requests: readonly AiProviderRequest[];
  /** The next `times` calls answer with this fault instead of the prompt's mock. */
  inject(fault: MockFault, times?: number): void;
  /**
   * The next `times` calls answer this output (as the model's JSON) instead of the prompt's mock:
   * tests script what a model might say, such as a line on a work item that does not exist.
   */
  answer(output: unknown, times?: number): void;
  /** Forgets the requests and any faults not yet used. */
  reset(): void;
}

export const MOCK_MODEL = 'mock-claude';

export function mockAiProvider(): MockAiProvider {
  const requests: AiProviderRequest[] = [];
  /** Faults and scripted answers, in the order the next calls take them. */
  const queue: ({ fault: MockFault } | { output: unknown })[] = [];
  return {
    name: 'mock',
    get requests() {
      return requests;
    },
    inject(fault, times = 1) {
      for (let i = 0; i < times; i += 1) queue.push({ fault });
    },
    answer(output, times = 1) {
      for (let i = 0; i < times; i += 1) queue.push({ output });
    },
    reset() {
      requests.length = 0;
      queue.length = 0;
    },
    async complete(request): Promise<AiProviderResponse> {
      requests.push(request);
      const next = queue.shift();
      const fault = next && 'fault' in next ? next.fault : undefined;
      if (fault === 'fail') throw new Error('mock provider failure');
      const base = { model: MOCK_MODEL, inputTokens: 100, outputTokens: 50 };
      if (next && 'output' in next) {
        return { ...base, stop: 'end', text: JSON.stringify(next.output) };
      }
      if (fault === 'refuse') return { ...base, stop: 'refusal', text: '' };
      if (fault === 'invalid') return { ...base, stop: 'end', text: '{"unexpected":true}' };
      if (fault === 'truncate') return { ...base, stop: 'max_tokens', text: '{"cut' };
      return { ...base, stop: 'end', text: JSON.stringify(request.mock()) };
    },
  };
}
