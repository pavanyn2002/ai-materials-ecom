import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, emitMetric } from '../src/logger';

function capture() {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(JSON.parse(String(chunk)));
      done();
    },
  });
  return { lines, stream };
}

describe('createLogger', () => {
  it('tags every line with the service name', () => {
    const { lines, stream } = capture();
    createLogger({ service: 'identity', destination: stream }).info('hello');
    expect(lines[0]).toMatchObject({ service: 'identity', msg: 'hello' });
  });

  it('redacts PII and secrets at any depth up to three levels', () => {
    const { lines, stream } = capture();
    createLogger({ service: 'identity', destination: stream }).info(
      {
        phone: '+919900000000',
        user: { email: 'a@b.in', profile: { gstin: '29ABCDE1234F1Z5' } },
        req: { headers: { authorization: 'Bearer secret', cookie: 'sid=1' } },
        otp: { code: '123456' },
        token: 'abc',
        bankAccount: '1234567890',
        address: { line1: '12 MG Road', pincode: '560001' },
        safe: 'kept',
      },
      'login',
    );
    const line = JSON.stringify(lines[0]);
    for (const secret of [
      '+919900000000',
      'a@b.in',
      '29ABCDE1234F1Z5',
      'Bearer secret',
      'sid=1',
      '123456',
      '"abc"',
      '1234567890',
      '12 MG Road',
    ]) {
      expect(line, secret).not.toContain(secret);
    }
    expect(line).toContain('kept');
  });
});

describe('emitMetric', () => {
  it('writes a CloudWatch embedded-metric record', () => {
    const { lines, stream } = capture();
    const logger = createLogger({ service: 'comms', destination: stream });
    emitMetric(
      logger,
      { namespace: 'platform/comms', name: 'DeliveryFailed', dimensions: { channel: 'email' } },
      new Date(1000),
    );
    expect(lines[0]).toMatchObject({
      _aws: {
        Timestamp: 1000,
        CloudWatchMetrics: [
          {
            Namespace: 'platform/comms',
            // The total too, without dimensions, which is what an alarm on the name reads.
            Dimensions: [['channel'], []],
            Metrics: [{ Name: 'DeliveryFailed', Unit: 'Count' }],
          },
        ],
      },
      channel: 'email',
      DeliveryFailed: 1,
    });
  });

  it('writes a metric without dimensions once', () => {
    const { lines, stream } = capture();
    emitMetric(createLogger({ service: 'payments', destination: stream }), {
      namespace: 'platform/payments',
      name: 'TrialBalanceFailed',
    });
    expect(lines[0]).toMatchObject({ _aws: { CloudWatchMetrics: [{ Dimensions: [[]] }] } });
  });
});
