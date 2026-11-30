// Support macros (docs/design/templates.md §2): a canned reply and the actions it suggests. The
// renderer fills the reply; the Support desk (R1-43) runs the actions, each with its own checks.
import { z } from 'zod';
import { fill, refuseLogic, Title, type DocumentType } from './shared';

const Action = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('refund'),
    reasonCode: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/),
  }),
  z.object({ kind: z.literal('reschedule') }),
  z.object({ kind: z.literal('escalate'), team: z.enum(['finance', 'ops', 'support_l2']) }),
  z.object({ kind: z.literal('close'), resolution: z.string().trim().min(2).max(200) }),
]);

export const MacroContent = z.object({
  title: Title,
  reply: z.string().trim().min(2).max(4000),
  actions: z.array(Action).max(5).default([]),
});
export type MacroContent = z.infer<typeof MacroContent>;

/** The ticket's facts the reply uses; the template's variables schema names them. */
export const MacroVariables = z.record(z.string(), z.unknown());
export type MacroVariables = z.infer<typeof MacroVariables>;

export function renderMacro(content: MacroContent, variables: MacroVariables) {
  return {
    title: content.title,
    // Plain text: it goes into the inbox reply box, which escapes on display.
    reply: fill(content.reply, variables, 'none'),
    actions: content.actions,
  };
}

export const MACRO: DocumentType<MacroContent, MacroVariables, ReturnType<typeof renderMacro>> = {
  content: MacroContent,
  check: (content) => refuseLogic(content.reply, 'The reply'),
  variables: MacroVariables,
  render: renderMacro,
};
