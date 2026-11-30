'use client';
// Recording what a person says (docs/design/voice-support.md §2.1, V13; plan TD-25): the
// browser's own recorder, stopped by the person or after a while, sent once for its transcript
// and then dropped. The words come back into the box beside it for the person to correct; the
// recording is kept nowhere. Without a microphone, or when no words come back, the person types.
import { useEffect, useRef, useState } from 'react';
import { transcribeVoice } from '../../app/actions/voice';
import { useT } from '../../i18n/client';
import { tradeVoice } from '../../i18n/messages/trade-voice';
import { base64Of, MAX_SECONDS, transcriptReasonKey, WEB_AUDIO_KB } from '../../lib/account/voice';
import { cta } from '../ds/styles';

type Phase = 'idle' | 'recording' | 'sending';

export function VoiceRecorder({
  maxKb,
  next,
  onHeard,
}: {
  /** The audio core-api takes at most; the page sends no more than a server action carries. */
  maxKb: number;
  /** The page it is on, for signing in again. */
  next: string;
  onHeard: (text: string) => void;
}) {
  const t = useT(tradeVoice);
  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set when the person leaves the page: what was being recorded is dropped, never sent. */
  const left = useRef(false);

  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
      if (timer.current) clearTimeout(timer.current);
      if (recorder.current?.state === 'recording') recorder.current.stop();
    };
  }, []);

  const send = async (blob: Blob) => {
    if (blob.size > Math.min(maxKb, WEB_AUDIO_KB) * 1024) {
      setPhase('idle');
      setProblem('too_long');
      return;
    }
    setPhase('sending');
    const form = new FormData();
    form.set('audio', base64Of(new Uint8Array(await blob.arrayBuffer())));
    form.set('contentType', blob.type);
    form.set('next', next);
    const heard = await transcribeVoice(undefined, form).catch(() => undefined);
    setPhase('idle');
    if (heard && heard.text !== null) onHeard(heard.text);
    else setProblem(heard?.reason ?? 'failed');
  };

  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    if (recorder.current?.state === 'recording') recorder.current.stop();
  };

  const start = async () => {
    setProblem(null);
    let stream: MediaStream | null = null;
    const letGo = (given: MediaStream) => given.getTracks().forEach((track) => track.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      // The person left while the browser was asking: the microphone goes back, unused.
      if (left.current) {
        letGo(stream);
        return;
      }
      const parts: Blob[] = [];
      const made = new MediaRecorder(stream);
      made.ondataavailable = (event) => {
        if (event.data.size > 0) parts.push(event.data);
      };
      const given = stream;
      made.onstop = () => {
        letGo(given);
        if (!left.current) void send(new Blob(parts, { type: made.mimeType }));
      };
      recorder.current = made;
      made.start();
      setPhase('recording');
      timer.current = setTimeout(stop, MAX_SECONDS * 1_000);
    } catch {
      // A microphone given but not recordable is let go too, never left on.
      if (stream) letGo(stream);
      setProblem('mic');
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="flex min-w-0 flex-wrap items-center gap-3">
        {phase === 'recording' ? (
          <button type="button" className={cta('signal', 'md')} onClick={stop}>
            {t('stop')}
          </button>
        ) : (
          <button
            type="button"
            className={cta('outline', 'md')}
            onClick={() => void start()}
            disabled={phase === 'sending'}
          >
            {t('record')}
          </button>
        )}
        <span className="text-sm text-ink-muted" role="status">
          {phase === 'recording' ? t('recording') : phase === 'sending' ? t('sending') : null}
        </span>
      </span>
      <small className="text-xs text-ink-muted">{t('recordHint', { seconds: MAX_SECONDS })}</small>
      {problem ? (
        <p className="text-sm text-ink-muted" role="alert">
          {t(transcriptReasonKey(problem))}
        </p>
      ) : null}
    </div>
  );
}
