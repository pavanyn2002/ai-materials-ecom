'use server';
// The style quiz's answers (docs/design/style-quiz.md §4, ST4): into the account when signed in;
// otherwise scored by Growth's preview and kept in this browser's `web_style` cookie until sign-in
// moves them. Saved, it returns to the style page with a code (W5); not saved, the quiz keeps the
// answers and says why (QuizSave), except when the photos changed, which needs a fresh deck.
import { randomUUID } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { errorCode } from '../../lib/account/messages';
import { coreApi, sessionToken } from '../../lib/account/session';
import { forgetMyStyle, previewStyle } from '../../lib/site-data';
import {
  encodeGuestStyle,
  quizAnswers,
  STYLE_COOKIE,
  STYLE_PATH,
  STYLE_DAYS,
  type QuizAnswer,
  type QuizSave,
} from '../../lib/storefront/style';

const back = (code: string): never => redirect(`${STYLE_PATH}?notice=${code}`);

type Saved = 'saved' | 'signed_out' | 'QUIZ_INVALID' | 'failed';

/** The account's answer. Core-api stamps a quiz without a reference with its own time. */
async function saveForCustomer(token: string, answers: QuizAnswer[]): Promise<Saved> {
  try {
    const { response, error } = await coreApi(token).PUT('/v1/me/style/quiz', {
      // The contract still asks for `takenAt`; it is now, and core-api uses its own clock.
      body: { answers, takenAt: new Date().toISOString() },
    });
    if (response.ok) return 'saved';
    if (response.status === 401) return 'signed_out';
    return response.status === 400 && errorCode(error) === 'QUIZ_INVALID'
      ? 'QUIZ_INVALID'
      : 'failed';
  } catch {
    return 'failed';
  }
}

export async function saveStyleQuiz(_previous: QuizSave, form: FormData): Promise<QuizSave> {
  const answers = quizAnswers(form.get('answers'));
  if (!answers) return { error: 'quiz' };
  const jar = await cookies();
  const token = await sessionToken();
  const saved = token ? await saveForCustomer(token, answers) : 'signed_out';
  if (saved === 'QUIZ_INVALID') redirect(`${STYLE_PATH}?retake=1&notice=QUIZ_INVALID`);
  if (saved === 'failed') return { error: 'failed' };
  if (saved === 'saved') {
    forgetMyStyle(token!);
    // The account now holds a newer quiz than any this browser kept.
    if (jar.has(STYLE_COOKIE)) jar.delete({ name: STYLE_COOKIE, path: '/' });
    return back('saved');
  }
  const scored = await previewStyle(answers);
  if (!scored) return { error: 'failed' };
  jar.set(
    STYLE_COOKIE,
    encodeGuestStyle({
      // A fresh reference per quiz: a retake is a new quiz for the move at sign-in (ST4).
      ref: randomUUID(),
      takenAt: new Date().toISOString(),
      answers,
      styles: scored.styles.map((s) => s.code),
      rooms: scored.rooms.map((r) => r.code),
    }),
    {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: STYLE_DAYS * 86_400,
    },
  );
  return back('saved_guest');
}
