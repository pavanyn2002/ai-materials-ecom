// The evaluation of voice order drafts (docs/design/voice-support.md §8; plan TD-25): a set of
// cases (what was said, what a recogniser heard), the measures a run of the pipeline is scored
// by, and what passes. Pure and independent of who transcribes and who drafts: the test suite
// runs it over the fakes on every build, and the same code runs over a live recogniser and model
// before a language is switched on (`commerce.voice.evaluated_languages`).
import { tokensOf } from './voice-rules';

export const EVAL_GROUPS = ['language', 'noise', 'quantity'] as const;
export type EvalGroup = (typeof EVAL_GROUPS)[number];

/** A line the speaker meant. */
export interface SaidLine {
  /** Words that name the product; a drafted line holding all of them is this line. */
  words: string;
  quantity: number;
  /**
   * False when the heard text no longer carries the quantity (lost in noise, or said in a
   * language the rules do not read): leaving it blank is then the right draft.
   */
  audible?: boolean;
}

export interface EvalCase {
  id: string;
  group: EvalGroup;
  said: SaidLine[];
  /** The transcript a recogniser returned for it. */
  heard: string;
}

/** A line as the pipeline drafted it. */
export interface DraftedLine {
  words: string;
  quantity: number | null;
  /** Marked for a second check before it can be confirmed (V6). */
  flagged: boolean;
}

/** Transcribe, draft and hold to the transcript: the pipeline under evaluation. */
export type EvalPipeline = (testCase: EvalCase) => Promise<DraftedLine[]>;

export interface GroupScore {
  /** Lines the speakers meant. */
  said: number;
  /** Of them, drafted. */
  found: number;
  /** Of them, drafted with the said quantity, or rightly left blank. */
  right: number;
  /** Drafted with another quantity and not flagged: the failure that matters most. */
  unflaggedWrong: number;
  /** Drafted lines whose words were not all in the heard text. */
  invented: number;
}

export type EvalReport = Record<EvalGroup, GroupScore>;

/** §8.2: the least share (in percent) of lines found and quantities right, per group. */
export const EVAL_THRESHOLDS: Record<EvalGroup, { foundPct: number; rightPct: number }> = {
  language: { foundPct: 90, rightPct: 90 },
  noise: { foundPct: 70, rightPct: 60 },
  // Loaded with figures a recogniser heard wrong: none of those can be right, only flagged.
  quantity: { foundPct: 90, rightPct: 70 },
};

const ZERO: GroupScore = { said: 0, found: 0, right: 0, unflaggedWrong: 0, invented: 0 };

const holds = (drafted: DraftedLine, said: SaidLine): boolean => {
  const have = new Set(tokensOf(drafted.words));
  return tokensOf(said.words).every((word) => have.has(word));
};

/** One case's score: each said line against the first drafted line that names it. */
export function scoreCase(testCase: EvalCase, drafted: readonly DraftedLine[]): GroupScore {
  const heard = new Set(tokensOf(testCase.heard));
  const lines = testCase.said.map((said) => ({ said, line: drafted.find((d) => holds(d, said)) }));
  const found = lines.filter((l) => l.line !== undefined);
  return {
    said: testCase.said.length,
    found: found.length,
    right: found.filter(
      ({ said, line }) =>
        line!.quantity === said.quantity || (line!.quantity === null && said.audible === false),
    ).length,
    unflaggedWrong: found.filter(
      ({ said, line }) =>
        line!.quantity !== null && line!.quantity !== said.quantity && !line!.flagged,
    ).length,
    invented: drafted.filter((d) => !tokensOf(d.words).every((word) => heard.has(word))).length,
  };
}

const add = (a: GroupScore, b: GroupScore): GroupScore => ({
  said: a.said + b.said,
  found: a.found + b.found,
  right: a.right + b.right,
  unflaggedWrong: a.unflaggedWrong + b.unflaggedWrong,
  invented: a.invented + b.invented,
});

/** §8.2: the set run through the pipeline, scored per group. */
export async function evaluateVoice(
  cases: readonly EvalCase[],
  pipeline: EvalPipeline,
): Promise<EvalReport> {
  let report: EvalReport = { language: ZERO, noise: ZERO, quantity: ZERO };
  for (const testCase of cases) {
    const score = scoreCase(testCase, await pipeline(testCase));
    report = { ...report, [testCase.group]: add(report[testCase.group], score) };
  }
  return report;
}

/** §8.2: what the report fails, in words; empty when the evaluation passes. */
export function evalFailures(report: EvalReport): string[] {
  return EVAL_GROUPS.flatMap((group) => {
    const score = report[group];
    const limits = EVAL_THRESHOLDS[group];
    const pct = (part: number) => (score.said === 0 ? 0 : (part * 100) / score.said);
    return [
      ...(score.said === 0 ? [`${group}: no case`] : []),
      ...(score.unflaggedWrong > 0
        ? [`${group}: ${score.unflaggedWrong} wrong quantities not flagged`]
        : []),
      ...(score.invented > 0 ? [`${group}: ${score.invented} lines invented`] : []),
      ...(pct(score.found) < limits.foundPct
        ? [`${group}: ${score.found} of ${score.said} lines found, below ${limits.foundPct}%`]
        : []),
      ...(pct(score.right) < limits.rightPct
        ? [`${group}: ${score.right} of ${score.said} quantities right, below ${limits.rightPct}%`]
        : []),
    ];
  });
}
