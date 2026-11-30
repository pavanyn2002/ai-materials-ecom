// HTML to PDF with headless Chromium (ADR-0022 T6). Documents are self-contained: JavaScript is
// off and the page is offline, so a template cannot run code or fetch anything (media.md §6).
import { chromium, type Browser } from 'playwright-core';
import type { HtmlToPdf } from './media';

export function chromiumPdf(): { htmlToPdf: HtmlToPdf; close(): Promise<void> } {
  let browser: Promise<Browser> | undefined;
  /**
   * One shared browser. Once it has gone (a crash, the memory killer) or failed to start, the next
   * document launches another rather than failing until the service restarts.
   */
  const launch = () => {
    const launched = chromium.launch({ headless: true });
    const forget = () => {
      if (browser === launched) browser = undefined;
    };
    launched.then((b) => b.on('disconnected', forget), forget);
    browser = launched;
    return launched;
  };
  return {
    async htmlToPdf(html) {
      const running = await (browser ?? launch());
      const context = await running.newContext({ javaScriptEnabled: false, offline: true });
      try {
        const page = await context.newPage();
        await page.route('**/*', (route) => route.abort());
        await page.setContent(html, { waitUntil: 'load' });
        const pdf = await page.pdf({
          format: 'A4',
          printBackground: true,
          margin: { top: '16mm', bottom: '16mm', left: '14mm', right: '14mm' },
        });
        return new Uint8Array(pdf);
      } finally {
        await context.close();
      }
    },
    async close() {
      if (browser) await (await browser).close();
    },
  };
}
