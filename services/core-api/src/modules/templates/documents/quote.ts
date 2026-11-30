// Quote templates (docs/design/templates.md §2, §3, T3, T5): rooms or areas of catalogue work
// items with quantities, priced from the rate library and totalled by Pricing. Each line records
// the rate it used, so a later rate never changes a quote already rendered or sent.
import { ROOM_TAGS, roomOf, SPEC_KEYS } from '@platform/contracts';
import { AppError } from '@platform/kernel';
import { z } from 'zod';
import {
  levyLineWire,
  lineAmount,
  PRICING_VERSION,
  priceServiceQuote,
  type LevyCharge,
} from '../../pricing';
import type { RenderContext, TemplatePorts, WorkItemFacts } from './ports';
import { PaiseString, ServiceCode, Title } from './shared';

/** A measured quantity: up to three decimals, never a float. */
export const Quantity = z.string().regex(/^\d{1,7}(\.\d{1,3})?$/, 'a quantity, e.g. "82.5"');
const QuantityName = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/, 'a lowercase name');

/**
 * What a line states about its materials (quote-comparison.md §2), e.g. `{ material: 'BWP
 * plywood', brand: 'Greenply' }`: the customer's comparison shows where vendors differ.
 */
export const Specs = z
  .partialRecord(z.enum(SPEC_KEYS), z.string().trim().min(1).max(80))
  .refine((specs) => Object.keys(specs).length > 0, 'Give at least one spec, or leave it out.');

const Line = z
  .object({
    workItemId: z.string().regex(/^wki_[0-9A-HJKMNP-TV-Z]{26}$/),
    description: z.string().trim().max(500).optional(),
    /** A fixed quantity, or the name of a measured one given at render time. */
    quantity: Quantity.optional(),
    quantityVar: QuantityName.optional(),
    /** A rate for this template only, instead of the rate library's. */
    ratePaise: PaiseString.optional(),
    specs: Specs.optional(),
  })
  .refine((line) => (line.quantity === undefined) !== (line.quantityVar === undefined), {
    message: 'Give a quantity or a quantityVar, not both.',
  });

export const QuoteContent = z.object({
  serviceCode: ServiceCode,
  sections: z
    .array(
      z.object({
        title: Title,
        /** The room the section prices (quote-comparison.md §2); untagged lines compare as "Other". */
        room: z.enum(ROOM_TAGS).optional(),
        lines: z.array(Line).min(1).max(100),
      }),
    )
    .min(1)
    .max(30),
  notes: z.string().trim().max(4000).optional(),
  validityDays: z.number().int().min(1).max(90).default(15),
});
export type QuoteContent = z.infer<typeof QuoteContent>;

export const QuoteVariables = z.object({
  city: z.string().trim().min(2).max(80),
  quantities: z.record(QuantityName, Quantity).default({}),
  vendorClassification: z.enum(['registered', 'unregistered']).default('registered'),
  interstate: z.boolean().default(false),
});
export type QuoteVariables = z.infer<typeof QuoteVariables>;

export interface QuoteLoaded {
  workItems: Map<string, WorkItemFacts>;
  rates: Awaited<ReturnType<TemplatePorts['resolveRates']>>;
  sacRateBps: number;
  /** The levies besides GST on the SAC (R3-15): none as shipped; null when one has no rate. */
  levies?: readonly LevyCharge[] | null;
  at: Date;
}

const lineIds = (content: QuoteContent) => [
  ...new Set(content.sections.flatMap((s) => s.lines.map((l) => l.workItemId))),
];

/** On save: every line names a work item of the template's service. */
export async function checkQuote(content: QuoteContent, ports: TemplatePorts): Promise<void> {
  const ids = lineIds(content);
  const found = new Map((await ports.workItems(ids)).map((w) => [w.id, w]));
  for (const id of ids) {
    const item = found.get(id);
    if (!item || item.status !== 'active') {
      throw new AppError('WORK_ITEM_INACTIVE', 422, `Work item ${id} is not an active work item.`);
    }
    if (item.serviceCode !== content.serviceCode) {
      throw new AppError(
        'WORK_ITEM_WRONG_SERVICE',
        422,
        `Work item ${id} belongs to ${item.serviceCode}, not ${content.serviceCode}.`,
      );
    }
  }
}

export async function loadQuote(
  content: QuoteContent,
  variables: QuoteVariables,
  ports: TemplatePorts,
  context: RenderContext,
): Promise<QuoteLoaded> {
  const ids = lineIds(content);
  const priced = content.sections.flatMap((s) => s.lines.filter((l) => !l.ratePaise));
  const [workItems, rates, sacRateBps, levies] = await Promise.all([
    ports.workItems(ids),
    ports.resolveRates(
      context.owners,
      [...new Set(priced.map((l) => l.workItemId))],
      variables.city,
      context.at,
    ),
    ports.sacRateBps(content.serviceCode, context.at),
    ports.sacLevies ? ports.sacLevies(content.serviceCode, context.at) : Promise.resolve([]),
  ]);
  return {
    workItems: new Map(workItems.map((w) => [w.id, w])),
    rates,
    sacRateBps,
    ...(levies === undefined ? { levies: null } : levies.length > 0 ? { levies } : {}),
    at: context.at,
  };
}

type LineProblem =
  | 'rate_missing'
  | 'work_item_archived'
  | 'materials_need_registered_vendor'
  // R3-15: a levy besides GST on the SAC has no rate, or would reach a milestone, whose money and
  // invoice carry GST alone (R3-16 carries levies on goods; services follow).
  | 'levy_rate_missing'
  | 'levy_not_invoiceable';

export function renderQuote(content: QuoteContent, variables: QuoteVariables, loaded: QuoteLoaded) {
  const problems: { line: string; problem: LineProblem }[] = [];
  const amounts: bigint[] = [];
  const sections = content.sections.map((section, s) => ({
    title: section.title,
    room: roomOf(section),
    lines: section.lines.map((line, l) => {
      const ref = `${s + 1}.${l + 1}`;
      const item = loaded.workItems.get(line.workItemId);
      if (!item)
        throw new AppError('TEMPLATE_OUTDATED', 422, `Work item ${line.workItemId} is gone.`);
      const quantity = line.quantity ?? variables.quantities[line.quantityVar as string];
      if (quantity === undefined) {
        throw new AppError('VARIABLES_INVALID', 422, 'A measured quantity is missing.', {
          errors: [`quantities.${line.quantityVar} is required`],
        });
      }
      const card = loaded.rates.get(line.workItemId);
      const rate = line.ratePaise
        ? { source: 'override' as const, ratePaise: line.ratePaise, rateId: null, cardId: null }
        : card
          ? {
              source: 'card' as const,
              ratePaise: String(card.ratePaise),
              rateId: card.rateId,
              cardId: card.cardId,
            }
          : { source: 'none' as const, ratePaise: null, rateId: null, cardId: null };
      if (rate.source === 'none') problems.push({ line: ref, problem: 'rate_missing' });
      // Archived items keep their unit (catalogue I10); the quote says so rather than failing.
      if (item.status !== 'active') problems.push({ line: ref, problem: 'work_item_archived' });
      // Supply and install is never for unregistered vendors (compliance §5.3).
      if (item.includesMaterials && variables.vendorClassification === 'unregistered') {
        problems.push({ line: ref, problem: 'materials_need_registered_vendor' });
      }
      const amount = rate.ratePaise === null ? null : lineAmount(BigInt(rate.ratePaise), quantity);
      if (amount !== null) amounts.push(amount);
      return {
        ref,
        workItemId: item.id,
        name: item.name,
        unit: item.unit,
        description: line.description ?? null,
        specs: line.specs ?? null,
        quantity,
        rate,
        amountPaise: amount === null ? null : String(amount),
      };
    }),
  }));
  // T3: the totals are Pricing's, for the lines that have an amount.
  const totals = priceServiceQuote({
    lineAmountsPaise: amounts,
    gstClassification: variables.vendorClassification,
    sacRateBps: BigInt(loaded.sacRateBps),
    interstate: variables.interstate,
    ...(loaded.levies?.length ? { levies: loaded.levies } : {}),
  });
  // R3-15: a quote with a levy besides GST renders, so the vendor and Ops see it, and is not sent
  // until milestones and their release invoices carry levies (services; goods do since R3-16).
  if (loaded.levies === null) problems.push({ line: 'totals', problem: 'levy_rate_missing' });
  if ((totals.levyPaise ?? 0n) > 0n) {
    problems.push({ line: 'totals', problem: 'levy_not_invoiceable' });
  }
  return {
    serviceCode: content.serviceCode,
    city: variables.city,
    vendorClassification: variables.vendorClassification,
    validityDays: content.validityDays,
    notes: content.notes ?? null,
    pricingVersion: PRICING_VERSION,
    pricedAt: loaded.at.toISOString(),
    /** The customer total as Money, for `{{money quote.total}}` in a contract (templates.md §2). */
    total: { amountPaise: String(totals.totalPaise), currency: 'INR' as const },
    sections,
    totals: {
      taxablePaise: String(totals.taxablePaise),
      gstPaise: String(totals.gstPaise),
      cgstPaise: String(totals.cgstPaise),
      sgstPaise: String(totals.sgstPaise),
      igstPaise: String(totals.igstPaise),
      totalPaise: String(totals.totalPaise),
      gstPayer: totals.gstPayer,
      sacRateBps: loaded.sacRateBps,
      ...(totals.levies
        ? {
            levies: totals.levies.map(levyLineWire),
            levyPaise: String(totals.levyPaise ?? 0n),
          }
        : {}),
    },
    /** A quote with problems renders for editing; Projects refuses to send it (§7). */
    complete: problems.length === 0,
    problems,
  };
}
