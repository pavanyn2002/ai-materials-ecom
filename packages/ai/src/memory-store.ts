// The store for tests and tools: settings, today's counts and the log in memory. Taking a unit is
// synchronous, so concurrent calls can never pass the quota (G1).
import type { AiCallLog, AiSettings, AiStore } from './types';

export interface MemoryAiStore extends AiStore {
  readonly calls: readonly AiCallLog[];
  set(purpose: string, settings: AiSettings): void;
  used(purpose: string, orgKey: string, day: string): number;
}

export function memoryAiStore(): MemoryAiStore {
  const settings = new Map<string, AiSettings>();
  const usage = new Map<string, number>();
  const calls: AiCallLog[] = [];
  const key = (purpose: string, orgKey: string, day: string) => `${purpose}|${orgKey}|${day}`;
  return {
    get calls() {
      return calls;
    },
    set(purpose, value) {
      settings.set(purpose, value);
    },
    used: (purpose, orgKey, day) => usage.get(key(purpose, orgKey, day)) ?? 0,
    async settings(purpose) {
      return settings.get(purpose) ?? null;
    },
    async consume(purpose, orgKey, day, quota) {
      const k = key(purpose, orgKey, day);
      const used = usage.get(k) ?? 0;
      if (used >= quota) return false;
      usage.set(k, used + 1);
      return true;
    },
    async giveBack(purpose, orgKey, day) {
      const k = key(purpose, orgKey, day);
      const used = usage.get(k) ?? 0;
      if (used > 1) usage.set(k, used - 1);
      else usage.delete(k);
    },
    async log(entry) {
      calls.push(entry);
    },
  };
}
