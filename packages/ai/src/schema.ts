// A prompt's Zod schema as the JSON schema structured outputs accept. The provider guarantees the
// shape; the constraints it cannot express (lengths, ranges, counts) are dropped here and checked
// by the gateway's Zod parse afterwards (G3).
import { z } from 'zod';

/** Keywords structured outputs reject; Zod still enforces them after the call. */
const DROPPED = new Set([
  '$schema',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'maxItems',
  'uniqueItems',
  'default',
]);
const FORMATS = new Set([
  'date-time',
  'time',
  'date',
  'duration',
  'email',
  'hostname',
  'uri',
  'ipv4',
  'ipv6',
  'uuid',
]);

/** Keywords whose value maps names (a field called `pattern`, say) to schemas: keys are kept. */
const NAMED = new Set(['properties', '$defs', 'definitions']);

function sanitise(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(sanitise);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (NAMED.has(key) && value !== null && typeof value === 'object') {
      out[key] = Object.fromEntries(
        Object.entries(value).map(([name, schema]) => [name, sanitise(schema)]),
      );
      continue;
    }
    // A record (`z.record`) would have to be closed and so always empty: refused at start.
    if ((key === 'additionalProperties' && value !== false) || key === 'patternProperties') {
      throw new Error('AI output schemas cannot hold records; name every field');
    }
    if (DROPPED.has(key)) continue;
    if (key === 'format' && !(typeof value === 'string' && FORMATS.has(value))) continue;
    // Only 0 or 1 is accepted; larger counts are left to Zod.
    if (key === 'minItems' && typeof value === 'number' && value > 1) {
      out[key] = 1;
      continue;
    }
    out[key] = sanitise(value);
  }
  if (out['type'] === 'object' || 'properties' in out) out['additionalProperties'] = false;
  return out;
}

/** The output schema in the form `output_config.format.schema` accepts. */
export function outputJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return sanitise(z.toJSONSchema(schema, { io: 'output', unrepresentable: 'throw' })) as Record<
    string,
    unknown
  >;
}
