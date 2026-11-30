// The PDF renderer's own rules (ADR-0022 T6, media.md §6) without a browser: one shared Chromium,
// each document in its own offline context with JavaScript off and every request aborted, the
// context closed even when rendering fails, and a new Chromium once the last one has gone or never
// started. media.test.ts renders real PDFs where Chromium is installed.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const chromium = vi.hoisted(() => ({ launch: vi.fn() }));
vi.mock('playwright-core', () => ({ chromium }));

const { chromiumPdf } = await import('../src/pdf');

interface FakeBrowser {
  contexts: { options: unknown; closed: boolean; routed: string[] }[];
  closed: boolean;
  disconnect(): void;
  on(event: string, listener: () => void): void;
  newContext(options: unknown): Promise<unknown>;
  close(): Promise<void>;
}

function fakeBrowser(options: { failPdf?: boolean } = {}): FakeBrowser {
  const listeners: (() => void)[] = [];
  const browser: FakeBrowser = {
    contexts: [],
    closed: false,
    disconnect: () => listeners.forEach((listener) => listener()),
    on: (event, listener) => {
      if (event === 'disconnected') listeners.push(listener);
    },
    async newContext(contextOptions) {
      const context = { options: contextOptions, closed: false, routed: [] as string[] };
      browser.contexts.push(context);
      return {
        newPage: async () => ({
          route: async (pattern: string, handler: (route: { abort(): void }) => void) => {
            context.routed.push(pattern);
            handler({ abort: () => undefined });
          },
          setContent: async () => undefined,
          pdf: async () => {
            if (options.failPdf) throw new Error('page crashed');
            return Buffer.from('%PDF-1.7 fake');
          },
        }),
        close: async () => {
          context.closed = true;
        },
      };
    },
    async close() {
      browser.closed = true;
    },
  };
  return browser;
}

const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

beforeEach(() => chromium.launch.mockReset());

describe('chromiumPdf', () => {
  it('renders each document offline with JavaScript off, in one shared browser', async () => {
    const browser = fakeBrowser();
    chromium.launch.mockResolvedValue(browser);
    const pdf = chromiumPdf();

    expect(text(await pdf.htmlToPdf('<p>One</p>'))).toBe('%PDF-1.7 fake');
    expect(text(await pdf.htmlToPdf('<p>Two</p>'))).toBe('%PDF-1.7 fake');

    expect(chromium.launch).toHaveBeenCalledTimes(1);
    expect(chromium.launch).toHaveBeenCalledWith({ headless: true });
    expect(browser.contexts).toHaveLength(2);
    for (const context of browser.contexts) {
      expect(context.options).toEqual({ javaScriptEnabled: false, offline: true });
      expect(context.routed).toEqual(['**/*']);
      expect(context.closed).toBe(true);
    }
    await pdf.close();
    expect(browser.closed).toBe(true);
  });

  it('closes the document’s context when rendering fails', async () => {
    const browser = fakeBrowser({ failPdf: true });
    chromium.launch.mockResolvedValue(browser);
    const pdf = chromiumPdf();
    await expect(pdf.htmlToPdf('<p>Broken</p>')).rejects.toThrow('page crashed');
    expect(browser.contexts[0]?.closed).toBe(true);
  });

  it('launches another browser once the last one has gone', async () => {
    const first = fakeBrowser();
    const second = fakeBrowser();
    chromium.launch.mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const pdf = chromiumPdf();
    await pdf.htmlToPdf('<p>Before</p>');
    first.disconnect();
    await pdf.htmlToPdf('<p>After</p>');
    expect(chromium.launch).toHaveBeenCalledTimes(2);
    expect(second.contexts).toHaveLength(1);
    // A stale disconnect from the first browser does not forget the second.
    first.disconnect();
    await pdf.htmlToPdf('<p>Again</p>');
    expect(chromium.launch).toHaveBeenCalledTimes(2);
  });

  it('tries again after a launch that failed', async () => {
    const browser = fakeBrowser();
    chromium.launch
      .mockRejectedValueOnce(new Error('no memory for Chromium'))
      .mockResolvedValueOnce(browser);
    const pdf = chromiumPdf();
    await expect(pdf.htmlToPdf('<p>One</p>')).rejects.toThrow('no memory for Chromium');
    expect(text(await pdf.htmlToPdf('<p>One</p>'))).toBe('%PDF-1.7 fake');
    expect(chromium.launch).toHaveBeenCalledTimes(2);
  });

  it('has nothing to close before the first document', async () => {
    await chromiumPdf().close();
    expect(chromium.launch).not.toHaveBeenCalled();
  });
});
