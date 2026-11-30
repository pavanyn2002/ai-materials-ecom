// A product's details suggested by AI from the seller's brochure or photos, and the seller's review
// of them (docs/design/listing-extraction.md §4, E2–E4): the suggestion turned into the review
// form's rows, words for how each value was read and why there is none, and the reviewed form
// read into core-api's proposal body with the fields kept as drafted. Pure: unit-tested.
import type { CoreApiPaths } from '@platform/contracts/clients/core-api';
import { proposalBody, type ProposalBody } from './proposals';

type ExtractAnswer =
  CoreApiPaths['/v1/orgs/{orgId}/listings/extract']['post']['responses'][200]['content']['application/json'];
/** What core-api suggests (E2): every value fits the category; the rest is refused with reasons. */
export type Suggestion = Extract<ExtractAnswer, { meta: unknown }>['draft'];
export type SuggestionMeta = Extract<ExtractAnswer, { meta: unknown }>['meta'];
export type NoDraftReason = Extract<ExtractAnswer, { draft: null }>['reason'];
export type AttributeSchema = Suggestion['schema'][number];
export type SuggestedAttribute = Suggestion['attributes'][number];

/** Where the page stands: asking, or reviewing what came back. */
export type ExtractState =
  | { step: 'ask'; error: string | null; reason: NoDraftReason | null }
  | {
      step: 'review';
      categoryId: string;
      photoIds: string[];
      suggestion: Suggestion;
      meta: SuggestionMeta;
    };

export const ASKING: Extract<ExtractState, { step: 'ask' }> = {
  step: 'ask',
  error: null,
  reason: null,
};

/** Photos a suggestion reads at most (the route's limit). */
export const MAX_EXTRACTION_PHOTOS = 6;

/** Why there is no suggestion (G6), and what the seller can do: the form always works. */
export const NO_DRAFT: Record<NoDraftReason, string> = {
  disabled: 'Reading brochures and photos is switched off just now. Propose the product yourself.',
  quota: 'You have used today’s suggestions. Propose the product yourself, or try again tomorrow.',
  refused: 'We could not read this material. Propose the product yourself.',
  invalid_output:
    'The suggestion did not come out right. Try again, or propose the product yourself.',
  failed: 'Reading the material failed just now. Try again in a minute, or propose it yourself.',
};

/** How a suggested value was read, for the line under its field. */
export function viaText(attribute: Pick<SuggestedAttribute, 'via' | 'term' | 'raw'>): string {
  const source = attribute.raw ? `“${attribute.raw}” in your material` : 'your material';
  switch (attribute.via) {
    case 'jargon':
      return `From ${source}: “${attribute.term ?? attribute.raw}” is our standard value.`;
    case 'unit':
      return `From ${source}, converted to our unit.`;
    case 'option':
    case 'as_is':
      return `From ${source}.`;
  }
}

/** Photo checks' words, for photos the seller may want to replace before proposing. */
export const PHOTO_ISSUE: Record<string, string> = {
  photo_low_resolution: 'small: a photo at least 600 pixels on its shorter side reads better',
  photo_odd_shape: 'very long and thin: show the product whole',
  photo_blurry: 'blurred: a sharp photo helps our team',
};

/** A form value as the review form holds it: one string, or several for a multi-choice. */
export type FormValue = string | string[];

/** One attribute of the category as the review form shows it, prefilled from the suggestion. */
export interface ReviewRow {
  key: string;
  label: string;
  type: AttributeSchema['type'];
  unit: string | null;
  options: string[];
  required: boolean;
  /** The suggested value as the form holds it; empty when there is none. */
  value: FormValue;
  /** How the value was read; null when the AI did not suggest one. */
  drafted: Pick<SuggestedAttribute, 'raw' | 'via' | 'term'> | null;
}

/** A typed value in the form's terms: yes/no, a number's digits, the options chosen. */
export function formValue(value: SuggestedAttribute['value']): FormValue {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) return [...value];
  return String(value);
}

/** Every attribute of the category, in its order, with what the AI suggested for it. */
export function reviewRows(suggestion: Pick<Suggestion, 'schema' | 'attributes'>): ReviewRow[] {
  return suggestion.schema.map((def) => {
    const suggested = suggestion.attributes.find((a) => a.key === def.key);
    const empty: FormValue = def.type === 'multi_enum' ? [] : '';
    return {
      key: def.key,
      label: def.label,
      type: def.type,
      unit: def.unit ?? null,
      options: def.options ?? [],
      required: def.required,
      value: suggested ? formValue(suggested.value) : empty,
      drafted: suggested ? { raw: suggested.raw, via: suggested.via, term: suggested.term } : null,
    };
  });
}

/** The form's field for an attribute, and the hidden one keeping the AI's value. */
export const attributeField = (key: string) => `attr.${key}`;
export const draftedField = (key: string) => `drafted.${key}`;

/** What the AI drafted, as the hidden fields carry it: comparable with what is submitted. */
export const draftedValue = (value: FormValue): string =>
  JSON.stringify(Array.isArray(value) ? [...value].sort() : value.trim());

/** The reviewed form as the server action reads it. */
export interface ReviewForm {
  /** title, brand, model, categoryId, hsn, gtin, note, as the proposal form names them. */
  fields: Record<string, string>;
  /** Each attribute's submitted values (`attr.<key>`, several for a multi-choice). */
  attributes: Record<string, string[]>;
  /** The AI's values as the hidden fields carried them (`drafted.<field>`). */
  drafted: Record<string, string>;
  /** The category's attributes the form was built from. */
  schema: readonly Pick<AttributeSchema, 'key' | 'type'>[];
  photoIds: readonly string[];
  /** The suggestion's call (E4). */
  callId: string;
}

export interface ReviewedBody extends ProposalBody {
  attributes: Record<string, string | number | boolean | string[]>;
  ai: { callId: string; fields: string[] };
}

const AIC_ID = /^aic_[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The reviewed form into core-api's body (E3, E4): attributes typed by the category's schema (a
 * blank one left out), and the fields the seller kept as the AI drafted them. core-api checks
 * every value against the schema again; this only reads the form.
 */
export function reviewBody(form: ReviewForm): { body: ReviewedBody } | { error: string } {
  const read = proposalBody(form.fields, form.photoIds);
  if ('error' in read) return read;
  if (!read.body.categoryId) return { error: 'form' };
  if (!AIC_ID.test(form.callId)) return { error: 'form' };
  const attributes: ReviewedBody['attributes'] = {};
  const kept: string[] = [];
  for (const def of form.schema) {
    const values = (form.attributes[def.key] ?? []).map((v) => v.trim()).filter(Boolean);
    if (values.length === 0) continue;
    const first = values[0]!;
    switch (def.type) {
      case 'multi_enum':
        attributes[def.key] = [...new Set(values)];
        break;
      case 'number': {
        const n = Number(first.replace(/,/g, ''));
        if (!Number.isFinite(n) || n < 0) return { error: 'attributes' };
        attributes[def.key] = n;
        break;
      }
      case 'boolean':
        if (first !== 'yes' && first !== 'no') return { error: 'attributes' };
        attributes[def.key] = first === 'yes';
        break;
      case 'enum':
      case 'text':
        attributes[def.key] = first;
        break;
    }
    const submitted = def.type === 'multi_enum' ? values : first;
    if (form.drafted[def.key] === draftedValue(submitted)) kept.push(def.key);
  }
  for (const name of ['title', 'brand', 'model'] as const) {
    const value = read.body[name];
    if (form.drafted[name] !== undefined && form.drafted[name] === draftedValue(value)) {
      kept.push(name);
    }
  }
  return { body: { ...read.body, attributes, ai: { callId: form.callId, fields: kept } } };
}

/** A category a product can live in, named with its path ("Tiles › Floor tiles"). */
export interface LeafChoice {
  id: string;
  name: string;
}

/**
 * The live categories products live in (leaves, catalogue.md I6), each with its path, in path
 * order: the extraction maps onto one leaf's schema.
 */
export function leafChoices(
  tree: readonly { id: string; parentId: string | null; name: string }[],
): LeafChoice[] {
  const byId = new Map(tree.map((c) => [c.id, c]));
  const parents = new Set(tree.flatMap((c) => (c.parentId ? [c.parentId] : [])));
  const path = (id: string): string[] => {
    const names: string[] = [];
    for (let node = byId.get(id); node && names.length < 4;) {
      names.unshift(node.name);
      node = node.parentId ? byId.get(node.parentId) : undefined;
    }
    return names;
  };
  return tree
    .filter((c) => !parents.has(c.id))
    .map((c) => ({ id: c.id, name: path(c.id).join(' › ') }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
