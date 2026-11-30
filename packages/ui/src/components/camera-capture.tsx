'use client';
// The in-app camera (docs/design/pwa.md §6, A7): "Use the camera" opens a viewfinder on the page
// with the back camera; "Take photo" hands a JPEG of the frame to the same path the file picker
// uses; "Done" stops the camera, as leaving the page does. Where the page cannot have the camera
// (not offered, refused, in use, or the Permissions-Policy says no) it says so and offers the
// phone's camera app instead: a file input with `capture`.
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { formatMessage } from '../i18n/format';
import { Button } from './primitives';

/** The camera's words, English by default; apps pass their language's (R3-02, i18n.md). */
export const CAMERA_TEXT = {
  region: 'Camera',
  viewfinder: 'Viewfinder',
  take: 'Take photo',
  done: 'Done',
  aim: 'Point the camera and take a photo.',
  taken: '{n} taken',
  unavailable: 'The camera cannot open here.',
  fallback: 'Use the phone’s camera app instead',
};
export type CameraText = typeof CAMERA_TEXT;

/** The longer side of a photo taken here. */
export const CAMERA_MAX_SIDE = 2_048;
const JPEG_QUALITY = 0.9;

export interface CameraCaptureProps {
  /** Each photo taken (or chosen in the camera app), one at a time. */
  onCapture: (photo: File) => void;
  /** What the opening button says. */
  label?: string;
  /** The types the fallback file input offers. */
  accept?: string;
  disabled?: boolean;
  now?: () => number;
  /** The words in the page's language (messages with `{n}` as the photos taken). */
  text?: Partial<CameraText> | undefined;
}

type CameraState = 'closed' | 'starting' | 'open' | 'unavailable';

/** A frame's size scaled to fit `max` on its longer side, never enlarged. */
export function frameSize(width: number, height: number, max: number = CAMERA_MAX_SIDE) {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** The video's current frame as a JPEG; null when there is no frame yet or no canvas. */
async function grab(video: HTMLVideoElement, now: number): Promise<File | null> {
  if (!video.videoWidth || !video.videoHeight) return null;
  const { width, height } = frameSize(video.videoWidth, video.videoHeight);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(video, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY),
  );
  return blob ? new File([blob], `photo-${now}.jpg`, { type: 'image/jpeg' }) : null;
}

const stopAll = (stream: MediaStream | null) => stream?.getTracks().forEach((t) => t.stop());

/** The camera's state and its three moves; the stream never outlives the page. */
function useCamera(onCapture: (photo: File) => void, now: () => number) {
  const [state, setState] = useState<CameraState>('closed');
  const [taken, setTaken] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  /** Whether the component is still on the page: a camera granted after it left is stopped. */
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopAll(stream.current);
    };
  }, []);

  // The element exists once open; the stream is attached then.
  useEffect(() => {
    const element = video.current;
    if (state !== 'open' || !element) return;
    element.srcObject = stream.current;
    void Promise.resolve(element.play?.()).catch(() => undefined);
  }, [state]);

  async function open() {
    if (!navigator.mediaDevices?.getUserMedia) return setState('unavailable');
    setState('starting');
    try {
      const granted = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      // The person left while the browser asked: the camera must not stay on with nobody here.
      if (!mounted.current) return stopAll(granted);
      stream.current = granted;
      setTaken(0);
      setState('open');
    } catch {
      setState('unavailable');
    }
  }

  function close() {
    stopAll(stream.current);
    stream.current = null;
    setState('closed');
  }

  async function take() {
    const photo = video.current ? await grab(video.current, now()) : null;
    if (!photo) return;
    setTaken((n) => n + 1);
    onCapture(photo);
  }

  return { state, taken, video, open, close, take };
}

export function CameraCapture({
  onCapture,
  label = 'Use the camera',
  accept = 'image/jpeg,image/png,image/webp',
  disabled = false,
  now = Date.now,
  text,
}: CameraCaptureProps) {
  const { state, taken, video, open, close, take } = useCamera(onCapture, now);
  const words = { ...CAMERA_TEXT, ...text };

  function chosen(event: ChangeEvent<HTMLInputElement>) {
    for (const file of event.currentTarget.files ?? []) onCapture(file);
    event.currentTarget.value = '';
  }

  if (state === 'open') {
    return (
      <div className="ui-camera" role="group" aria-label={words.region}>
        <video
          ref={video}
          className="ui-camera__view"
          playsInline
          muted
          aria-label={words.viewfinder}
        />
        <div className="ui-camera__actions">
          <Button onClick={() => void take()}>{words.take}</Button>
          <Button variant="secondary" onClick={close}>
            {words.done}
          </Button>
        </div>
        <p className="ui-camera__status" role="status" aria-live="polite">
          {taken === 0 ? words.aim : formatMessage('en', words.taken, { n: taken })}
        </p>
      </div>
    );
  }

  return (
    <div className="ui-camera">
      <Button
        variant="secondary"
        loading={state === 'starting'}
        disabled={disabled}
        onClick={() => void open()}
      >
        {label}
      </Button>
      {state === 'unavailable' ? (
        <p className="ui-camera__status" role="status">
          {words.unavailable}{' '}
          <label className="ui-camera__fallback">
            {words.fallback}
            <input
              type="file"
              accept={accept}
              capture="environment"
              className="ui-visually-hidden"
              disabled={disabled}
              onChange={chosen}
            />
          </label>
        </p>
      ) : null}
    </div>
  );
}
