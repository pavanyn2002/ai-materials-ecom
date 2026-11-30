import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { fixedClock } from '@platform/kernel';
import { mockClient } from 'aws-sdk-client-mock';
import { describe, expect, it } from 'vitest';
import { createBreaker, logChannel, sesEmailChannel, withTimeout } from '../src/channels';

describe('SES email channel', () => {
  it('sends HTML email from the configured sender and returns the SES message id', async () => {
    const ses = mockClient(SESv2Client);
    ses.on(SendEmailCommand).resolves({ MessageId: 'ses-123' });
    const channel = sesEmailChannel({
      client: new SESv2Client({ region: 'ap-south-1' }),
      from: 'Brand <no-reply@brand.example>',
      configurationSet: 'transactional',
    });
    const result = await channel.send({
      to: 'a@b.in',
      subject: 'Hi',
      body: '<p>Hi</p>',
      idempotencyKey: 'k',
    });
    expect(result).toEqual({ providerMessageId: 'ses-123' });
    const input = ses.commandCalls(SendEmailCommand)[0]?.args[0].input;
    expect(input).toMatchObject({
      FromEmailAddress: 'Brand <no-reply@brand.example>',
      Destination: { ToAddresses: ['a@b.in'] },
      ConfigurationSetName: 'transactional',
      Content: { Simple: { Subject: { Data: 'Hi' }, Body: { Html: { Data: '<p>Hi</p>' } } } },
    });
    ses.restore();
  });

  it('treats a missing message id as a failure', async () => {
    const ses = mockClient(SESv2Client);
    ses.on(SendEmailCommand).resolves({});
    const channel = sesEmailChannel({
      client: new SESv2Client({ region: 'ap-south-1' }),
      from: 'x@y.in',
    });
    await expect(channel.send({ to: 'a@b.in', body: 'x', idempotencyKey: 'k' })).rejects.toThrow(
      /MessageId/,
    );
    ses.restore();
  });
});

describe('log channel, timeout and breaker', () => {
  it('prints messages for local development', async () => {
    const lines: string[] = [];
    await logChannel('sms', (line) => lines.push(line)).send({
      to: '+919900000001',
      body: 'hi',
      idempotencyKey: 'k',
    });
    await logChannel('email', (line) => lines.push(line)).send({
      to: 'a@b.in',
      subject: 'S',
      body: 'b',
      idempotencyKey: 'k',
    });
    expect(lines).toEqual(['[dev sms] to +919900000001 | hi\n', '[dev email] to a@b.in | S | b\n']);
  });

  it('times out slow providers', async () => {
    await expect(withTimeout(new Promise(() => {}), 10, 'slow')).rejects.toThrow(/slow timed out/);
    await expect(withTimeout(Promise.resolve(1), 10, 'fast')).resolves.toBe(1);
  });

  it('closes again after a success', () => {
    const breaker = createBreaker({ clock: fixedClock(new Date()), threshold: 2 });
    breaker.failed('p');
    breaker.failed('p');
    expect(breaker.allows('p')).toBe(false);
    breaker.succeeded('p');
    expect(breaker.allows('p')).toBe(true);
  });
});
