// Local-only email channel: plain SMTP to Mailpit (R0-14), so a developer sees real emails with
// the brand sender. No TLS or auth; config refuses it in production, where SES is used.
import { randomUUID } from 'node:crypto';
import { connect, type Socket } from 'node:net';
import type { Channel } from './channels';
import { textNow, type LiveText } from './brand';
import { foldWords, headerText } from './encoded-words';

const TIMEOUT_MS = 5_000;
const SUBJECT = 'Subject: ';

/** Reads one full SMTP reply (multi-line replies end with `NNN `) and checks its code. */
function reply(socket: Socket, expected: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n').filter(Boolean);
      const last = lines.at(-1);
      if (!last || !buffer.endsWith('\r\n') || last[3] !== ' ') return;
      socket.off('data', onData);
      if (Number(last.slice(0, 3)) === expected) resolve(buffer);
      else reject(new Error(`SMTP ${last.slice(0, 3)}: expected ${expected}`));
    };
    socket.on('data', onData);
  });
}

export function smtpEmailChannel(options: { host: string; port: number; from: LiveText }): Channel {
  return {
    kind: 'email',
    provider: 'smtp',
    async send(message) {
      // The sender is a setting (R2-75), read at each send.
      const from = textNow(options.from);
      const fromAddress = /<([^>]+)>/.exec(from)?.[1] ?? from;
      const socket = connect({ host: options.host, port: options.port });
      socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error('SMTP timeout')));
      const failed = new Promise<never>((_, reject) => socket.once('error', reject));
      failed.catch(() => undefined); // observed through the races below
      const say = async (line: string, expected: number) => {
        socket.write(`${line}\r\n`);
        return Promise.race([reply(socket, expected), failed]);
      };
      const messageId = `<${randomUUID()}@${fromAddress.split('@')[1] ?? 'localhost'}>`;
      try {
        await Promise.race([reply(socket, 220), failed]);
        await say('EHLO localhost', 250);
        await say(`MAIL FROM:<${fromAddress}>`, 250);
        await say(`RCPT TO:<${message.to}>`, 250);
        await say('DATA', 354);
        const body = message.body.replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
        const mail = [
          `From: ${foldWords(from)}`,
          `To: ${message.to}`,
          // RFC 2047 encoded words for a subject with ₹ or Devanagari, folded within 76 characters.
          `${SUBJECT}${headerText(message.subject ?? '', { lead: SUBJECT.length })}`,
          `Date: ${new Date().toUTCString()}`,
          `Message-ID: ${messageId}`,
          'MIME-Version: 1.0',
          'Content-Type: text/html; charset=utf-8',
          'Content-Transfer-Encoding: 8bit',
          '',
          body,
          '.',
        ].join('\r\n');
        await say(mail, 250);
        socket.write('QUIT\r\n');
        return { providerMessageId: messageId };
      } finally {
        socket.end();
      }
    },
  };
}
