// The promoter's RERA project registration on a property-sale offering (FG-04; RERA Act 2016
// s.11(2): every advertisement of a registered project names its registration number, and s.3:
// a project is registered before it is advertised). An offering on a line that sells property
// carries the number as the state's RERA prints it, or says why there is none: a resale of a
// finished unit, or a project below s.3(2)(a)'s size. Each state's format is a setting
// (`enquiries.rera.project_formats`); a state without one takes a plain shape. Pure.
// An engineering reading, not legal advice: lawyer to confirm the formats and the exemptions.
import type { Refusal } from './rules';

/** Why an offering on a property-sale line names no RERA project (FG-04). */
export const RERA_EXEMPTIONS = ['resale', 'small_project'] as const;
export type ReraExemption = (typeof RERA_EXEMPTIONS)[number];

/** One state's format, as the setting holds it: the two-digit GST state code, a pattern, a sample. */
// A type, not an interface, so a `records` setting's value holds it as it is.
export type ReraFormat = {
  state: string;
  pattern: string;
  example: string;
};

/** The longest number taken, and the shape a state without a format of its own must have. */
export const RERA_PROJECT_MAX = 80;
export const RERA_PROJECT_ANY = /^[A-Za-z0-9][A-Za-z0-9/. ()-]{4,79}$/;
/** A format's pattern: anchored, short, so a state's check stays cheap. */
export const RERA_PATTERN_MAX = 200;

/** The pattern a number in `gstState` must match: the state's own, else the plain shape. */
export function reraPatternFor(
  formats: readonly ReraFormat[],
  gstState: string | null,
): { pattern: RegExp; example: string | null } {
  const own = gstState === null ? undefined : formats.find((f) => f.state === gstState);
  if (!own) return { pattern: RERA_PROJECT_ANY, example: null };
  return { pattern: new RegExp(own.pattern), example: own.example };
}

/** Why a number does not fit its state's format (422), or null; a blank one is not checked here. */
export function reraNumberRefusal(
  number: string,
  gstState: string | null,
  formats: readonly ReraFormat[],
): Refusal | null {
  const { pattern, example } = reraPatternFor(formats, gstState);
  if (number.length <= RERA_PROJECT_MAX && pattern.test(number)) return null;
  return {
    code: 'RERA_PROJECT_INVALID',
    message: example
      ? `Give the RERA project registration number as the state's RERA prints it, for example ${example}.`
      : "Give the RERA project registration number as the state's RERA prints it.",
  };
}

/**
 * Why a property-sale offering may not be listed (FG-04), or null: it names the promoter's RERA
 * project registration in its state's format, or one exemption, not both and not neither. An
 * offering on any other line is never refused for it.
 */
export function reraListingRefusal(input: {
  propertySale: boolean;
  number: string | null;
  exemption: ReraExemption | null;
  gstState: string | null;
  formats: readonly ReraFormat[];
}): Refusal | null {
  if (!input.propertySale) return null;
  if (input.number !== null && input.exemption !== null) {
    return {
      code: 'RERA_PROJECT_INVALID',
      message: 'Give the RERA project registration number, or say why there is none, not both.',
    };
  }
  if (input.exemption !== null) return null;
  if (input.number === null) {
    return {
      code: 'RERA_PROJECT_MISSING',
      message:
        'A property sale names its RERA project registration number, or says why it has none (a resale, or a project too small to register).',
    };
  }
  return reraNumberRefusal(input.number, input.gstState, input.formats);
}

/** Why a format list does not fit (each pattern compiles, is anchored, and its sample matches). */
export function reraFormatProblems(formats: readonly ReraFormat[]): string[] {
  return formats.flatMap((f) => {
    if (!f.pattern.startsWith('^') || !f.pattern.endsWith('$')) {
      return [`${f.state}: the pattern starts with ^ and ends with $`];
    }
    let pattern: RegExp;
    try {
      pattern = new RegExp(f.pattern);
    } catch {
      return [`${f.state}: the pattern is not a regular expression`];
    }
    return pattern.test(f.example) ? [] : [`${f.state}: the example does not match the pattern`];
  });
}
