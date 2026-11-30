'use client';
// AR preview of the floor (docs/design/own-photo-visualiser.md §5, R7): offered only when the
// browser supports WebXR `immersive-ar`; elsewhere a sentence says so and the photo visualiser
// stays the way. In a session, a reticle follows the floor the phone finds (hit-testing) and a tap
// lays a two-metre patch of the product there at its real size, drawn with WebGL from the same
// texture the canvas uses (through the site's relay). Nothing here runs until the button is pressed.
// In the site's look (TF-UI-40): its own `data-ds` root; the overlay floats over the camera view.
import { cn } from '@brand/site-ui';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useT } from '../../i18n/client';
import { discoverVisualiser } from '../../i18n/messages/discover-visualiser';
import { arSupported, arText, floorPatch, PATCH_MM, xrOf } from '../../lib/visualiser/ar';
import { cta, HINT } from '../ds/styles';

export interface ArPreviewProps {
  /** The texture's image, on the site's own origin. */
  textureSrc: string;
  widthMm: number;
  heightMm: number;
  title: string;
}

type ArState = 'checking' | 'unsupported' | 'ready' | 'running' | 'failed';

// i18n-ignore: GLSL shader source
const VERTEX = `#version 300 es
in vec3 position; in vec2 uv;
uniform mat4 projection, view, model;
out vec2 vUv;
void main() { vUv = uv; gl_Position = projection * view * model * vec4(position, 1.0); }`;
// i18n-ignore: GLSL shader source
const FRAGMENT = `#version 300 es
precision mediump float;
in vec2 vUv; uniform sampler2D tex; uniform float alpha;
out vec4 colour;
void main() { colour = vec4(texture(tex, vUv).rgb, alpha); }`;

function program(gl: WebGL2RenderingContext): WebGLProgram {
  const made = gl.createProgram();
  for (const [kind, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(kind)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(made, shader);
  }
  gl.linkProgram(made);
  if (!gl.getProgramParameter(made, gl.LINK_STATUS)) throw new Error('AR shaders did not link');
  return made;
}

function loadTexture(gl: WebGL2RenderingContext, src: string): Promise<WebGLTexture> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      resolve(texture);
    };
    image.onerror = () => reject(new Error('AR texture did not load'));
    image.src = src;
  });
}

/** The WebXR shapes the session uses; TypeScript's DOM library has none. */
interface XrPose {
  transform: { matrix: Float32Array; inverse: { matrix: Float32Array } };
}
interface XrView extends XrPose {
  projectionMatrix: Float32Array;
}
interface XrFrameLike {
  getViewerPose(space: unknown): { views: XrView[] } | null;
  getHitTestResults(source: unknown): { getPose(space: unknown): XrPose | null }[];
}
interface XrLayerLike {
  framebuffer: WebGLFramebuffer | null;
  getViewport(view: XrView): { x: number; y: number; width: number; height: number };
}
interface XrSessionLike {
  renderState: { baseLayer: XrLayerLike };
  updateRenderState(state: { baseLayer: XrLayerLike }): Promise<void> | void;
  requestReferenceSpace(type: string): Promise<unknown>;
  requestHitTestSource(options: { space: unknown }): Promise<unknown>;
  addEventListener(type: string, listener: () => void): void;
  requestAnimationFrame(callback: (time: number, frame: XrFrameLike) => void): number;
  end(): Promise<void>;
}
type XrLayerConstructor = new (session: XrSessionLike, gl: WebGL2RenderingContext) => XrLayerLike;

async function runSession(props: ArPreviewProps, overlay: HTMLElement, onEnd: () => void) {
  const xr = xrOf(navigator)!;
  const session = (await xr.requestSession('immersive-ar', {
    requiredFeatures: ['hit-test'],
    optionalFeatures: ['dom-overlay'],
    domOverlay: { root: overlay },
  })) as XrSessionLike;
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    xrCompatible: true,
    alpha: true,
  }) as WebGL2RenderingContext;
  const XRLayer = (window as unknown as { XRWebGLLayer: XrLayerConstructor }).XRWebGLLayer;
  await session.updateRenderState({ baseLayer: new XRLayer(session, gl) });
  const local = await session.requestReferenceSpace('local');
  const viewer = await session.requestReferenceSpace('viewer');
  const hits = await session.requestHitTestSource({ space: viewer });
  const shader = program(gl);
  const texture = await loadTexture(gl, props.textureSrc);
  const patch = floorPatch(PATCH_MM, props);
  const buffer = (data: Float32Array, name: string, size: number) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const at = gl.getAttribLocation(shader, name);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
  };
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  buffer(patch.positions, 'position', 3);
  buffer(patch.uvs, 'uv', 2);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, patch.indices, gl.STATIC_DRAW);
  const uniform = (name: string) => gl.getUniformLocation(shader, name);

  let aimed: Float32Array | null = null;
  let placed: Float32Array | null = null;
  session.addEventListener('select', () => {
    if (aimed) placed = aimed;
  });
  session.addEventListener('end', onEnd);
  const frame = (_time: number, xrFrame: XrFrameLike) => {
    session.requestAnimationFrame(frame);
    const pose = xrFrame.getViewerPose(local);
    const hit = xrFrame.getHitTestResults(hits)[0]?.getPose(local);
    aimed = hit ? new Float32Array(hit.transform.matrix) : null;
    const layer = session.renderState.baseLayer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const model = placed ?? aimed;
    if (!pose || !model) return;
    gl.useProgram(shader);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(vao);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniformMatrix4fv(uniform('model'), false, model);
    // Faint while aiming, solid once placed.
    gl.uniform1f(uniform('alpha'), placed ? 1 : 0.6);
    for (const view of pose.views) {
      const port = layer.getViewport(view);
      gl.viewport(port.x, port.y, port.width, port.height);
      gl.uniformMatrix4fv(uniform('projection'), false, view.projectionMatrix);
      gl.uniformMatrix4fv(uniform('view'), false, view.transform.inverse.matrix);
      gl.drawElements(gl.TRIANGLES, patch.indices.length, gl.UNSIGNED_SHORT, 0);
    }
  };
  session.requestAnimationFrame(frame);
  return () => session.end().catch(() => undefined);
}

export function ArPreview(props: ArPreviewProps) {
  const t = useT(discoverVisualiser);
  const words = arText(useLocale());
  const [state, setState] = useState<ArState>('checking');
  const overlay = useRef<HTMLDivElement>(null);
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => {
    let current = true;
    void arSupported(typeof navigator === 'undefined' ? undefined : navigator).then((yes) => {
      if (current) setState(yes ? 'ready' : 'unsupported');
    });
    return () => {
      current = false;
      stop.current?.();
    };
  }, []);

  const start = async () => {
    if (!overlay.current) return;
    setState('running');
    try {
      stop.current = await runSession(props, overlay.current, () => setState('ready'));
    } catch {
      setState('failed');
    }
  };

  return (
    <div data-ds data-ar={state} className="flex min-w-0 flex-col items-start gap-2">
      {state === 'ready' ? (
        <button type="button" className={cta('outline', 'md')} onClick={start}>
          {words.offer}
        </button>
      ) : state === 'unsupported' ? (
        <p className={HINT}>{words.unsupported}</p>
      ) : state === 'failed' ? (
        <p className={HINT} role="status">
          {words.failed}
        </p>
      ) : null}
      <div
        ref={overlay}
        hidden={state !== 'running'}
        className={cn(
          'fixed inset-x-4 bottom-4 grid gap-2 rounded-xl bg-surface p-3 text-sm text-ink shadow-overlay',
          state !== 'running' && 'hidden',
        )}
      >
        <p role="status">
          {words.placing} {props.title}
        </p>
        <button type="button" className={cta('brand', 'md')} onClick={() => stop.current?.()}>
          {t('leaveAr')}
        </button>
      </div>
    </div>
  );
}
