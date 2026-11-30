// The room survey filed with an inspection (docs/design/inspection-reports.md §2) and the report's
// content. Figures are kept as typed (R2); the report names a room only by its position.
import { z } from 'zod';

const MediaId = z.string().regex(/^med_[0-9A-HJKMNP-TV-Z]{26}$/);

/** A dimension as the inspector typed it: up to three digits, two decimals, above 0. */
const Dimension = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, 'a figure such as 12 or 10.5')
  .refine((value) => Number(value) > 0, 'above 0');

/**
 * Rooms per survey the database holds (adaptability.md §7); `projects.inspections.max_rooms` is
 * the limit in force.
 */
export const ROOMS_CEILING = 100;

export const SurveyRoom = z.object({
  name: z.string().trim().min(1).max(60),
  lengthText: Dimension,
  widthText: Dimension,
  heightText: Dimension,
  damp: z.boolean(),
  cracks: z.boolean(),
  levelling: z.boolean(),
  photos: z.array(MediaId).min(2).max(4),
  note: z.string().trim().max(1_000).optional(),
});
export type SurveyRoom = z.infer<typeof SurveyRoom>;

export const Survey = z
  .object({ unit: z.enum(['ft', 'm']), rooms: z.array(SurveyRoom).min(1).max(ROOMS_CEILING) })
  .refine(
    (survey) => {
      const ids = survey.rooms.flatMap((r) => r.photos);
      return new Set(ids).size === ids.length;
    },
    { message: 'Each photo goes in one room once.', path: ['rooms'] },
  );
export type Survey = z.infer<typeof Survey>;

/** The shipped limit of rooms per survey: `projects.inspections.max_rooms`'s default. */
export const MAX_ROOMS = 20;

/** The survey as routes answer it: as filed. */
export const SurveyDto = z.object({
  unit: z.enum(['ft', 'm']),
  rooms: z.array(
    z.object({
      name: z.string(),
      lengthText: z.string(),
      widthText: z.string(),
      heightText: z.string(),
      damp: z.boolean(),
      cracks: z.boolean(),
      levelling: z.boolean(),
      photos: z.array(z.string()),
      note: z.string().optional(),
    }),
  ),
});

/** Every photo in a survey, in room order. */
export const surveyPhotoIds = (survey: Survey | null | undefined): string[] =>
  survey ? survey.rooms.flatMap((r) => r.photos) : [];

/**
 * Every photo of a filed inspection: the checklist's photo answers and the survey's rooms. Vendors
 * see these (P1), and an AI quote draft may send them (ai-quote-drafts.md Q1).
 */
export const reportPhotoIds = (
  r: { answers: Record<string, unknown>; survey: Survey | null } | null | undefined,
): string[] =>
  r
    ? [
        ...Object.values(r.answers).flatMap((value) =>
          Array.isArray(value)
            ? value.filter((v): v is string => typeof v === 'string' && v.startsWith('med_'))
            : [],
        ),
        ...surveyPhotoIds(r.survey),
      ]
    : [];

export const CONDITIONS = ['good', 'fair', 'poor'] as const;

/**
 * A report's words (§2). Also the AI draft's output schema (no records, G3); `position` is a
 * survey room, 1-based, each at most once (checked against the survey where it is used).
 */
export const ReportContent = z.object({
  summary: z.string().min(1).max(1_500),
  condition: z.enum(CONDITIONS),
  rooms: z
    .array(
      z.object({
        position: z.number().int().min(1).max(ROOMS_CEILING),
        observations: z.string().max(1_000),
        recommendations: z.string().max(1_000),
      }),
    )
    .max(ROOMS_CEILING),
  recommendations: z.array(z.string().min(1).max(300)).max(10),
  nextSteps: z.string().max(1_000),
});
export type ReportContent = z.infer<typeof ReportContent>;

/** Whether every room of `content` names a room of the survey, once (R2, §7 `ROOM_UNKNOWN`). */
export function roomsKnown(content: ReportContent, survey: Survey | null): boolean {
  const count = survey?.rooms.length ?? 0;
  const positions = content.rooms.map((r) => r.position);
  return new Set(positions).size === positions.length && positions.every((p) => p <= count);
}
