// Declaring a prompt: a typed identity function, so a feature's prompt keeps its input and output
// types where the gateway is called.
import type { AiPrompt } from './types';

export function definePrompt<I, O>(prompt: AiPrompt<I, O>): AiPrompt<I, O> {
  return prompt;
}
