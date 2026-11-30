// Contract templates (docs/design/templates.md §2, T6): clauses whose `{{expressions}}` are filled
// from the accepted quote and the parties, with the quote and plan as annexures. Logic is refused,
// and a missing variable is an error, so a contract never goes out with a blank.
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import { fill, refuseLogic, ServiceCode, Title, type DocumentType } from './shared';

const ANNEXURES = ['quote', 'plan'] as const;

export const ContractContent = z.object({
  serviceCode: ServiceCode,
  title: Title,
  clauses: z
    .array(z.object({ heading: Title, body: z.string().trim().min(2).max(10_000) }))
    .min(1)
    .max(80),
  /** Rendered documents the contract carries whole, from the variables of the same name. */
  annexures: z.array(z.enum(ANNEXURES)).max(ANNEXURES.length).default([]),
});
export type ContractContent = z.infer<typeof ContractContent>;

/** The template's own variables schema says what the clauses use; the renderer needs an object. */
export const ContractVariables = z.record(z.string(), z.unknown());
export type ContractVariables = z.infer<typeof ContractVariables>;

export function checkContract(content: ContractContent): void {
  content.clauses.forEach((clause, i) => refuseLogic(clause.body, `Clause ${i + 1}`));
}

export function renderContract(content: ContractContent, variables: ContractVariables) {
  const annexures = Object.fromEntries(
    content.annexures.map((name) => {
      const document = variables[name];
      if (document === null || typeof document !== 'object') {
        throw new AppError('VARIABLES_INVALID', 422, `The ${name} annexure is missing.`, {
          errors: [`${name} is required`],
        });
      }
      return [name, document];
    }),
  );
  return {
    serviceCode: content.serviceCode,
    title: content.title,
    // HTML-escaped: the clauses go into the contract PDF's HTML (Documents & Media).
    clauses: content.clauses.map((clause, i) => ({
      number: i + 1,
      heading: clause.heading,
      body: fill(clause.body, variables, 'html'),
    })),
    annexures,
  };
}

export const CONTRACT: DocumentType<
  ContractContent,
  ContractVariables,
  ReturnType<typeof renderContract>
> = {
  content: ContractContent,
  check: checkContract,
  variables: ContractVariables,
  render: renderContract,
};
