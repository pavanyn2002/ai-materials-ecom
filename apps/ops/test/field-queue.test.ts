// Field mode's queue tells its pages when a send has filed a report (FI-16): the list on screen
// came from the server before the report arrived, so it is read again; a send that filed nothing
// (no signal) changes nothing on the server and asks for no reload. The phone's store and the
// network are faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStore, Unreachable, type Transport } from '../src/lib/field-outbox';

const fake = vi.hoisted(() => ({
  online: true,
  store: undefined as unknown,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => undefined }) }));
vi.mock('../src/lib/field-idb', () => ({
  fieldStore: () => Promise.resolve({ store: fake.store, durable: true }),
}));
vi.mock('../src/lib/field-http', () => {
  const fieldTransport: Transport = {
    upload: () => Promise.resolve('med_1'),
    send: () => (fake.online ? Promise.resolve() : Promise.reject(new Unreachable())),
  };
  return { fieldTransport };
});

import { onReportsSent, queueReport, sendQueued } from '../src/components/field-queue';

const ME = 'usr_1';

const report = (clientId: string) => ({
  clientId,
  userId: ME,
  projectId: 'prj_1',
  label: 'Bathroom, Bengaluru',
  answers: { water_ok: true },
  photos: [],
  queuedAt: '2026-12-08T05:00:00.000Z',
});

beforeEach(() => {
  fake.online = true;
  fake.store = memoryStore();
});

describe('the queue telling its pages a report was filed', () => {
  it('tells them once a queued report has been sent', async () => {
    // Arrange
    const reload = vi.fn();
    const stop = onReportsSent(reload);

    // Act
    await queueReport(report('c-1'));
    await sendQueued(ME);

    // Assert
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
  });

  it('says nothing while the report still waits for a signal, then tells them when it goes', async () => {
    // Arrange
    fake.online = false;
    const reload = vi.fn();
    const stop = onReportsSent(reload);

    // Act: no signal
    await queueReport(report('c-2'));
    const waiting = await sendQueued(ME);

    // Assert
    expect(waiting).toMatchObject({ sent: 0, waiting: 1 });
    expect(reload).not.toHaveBeenCalled();

    // Act: the signal returns
    fake.online = true;
    const sent = await sendQueued(ME);

    // Assert
    expect(sent).toMatchObject({ sent: 1 });
    expect(reload).toHaveBeenCalledTimes(1);
    stop();
  });

  it('says nothing when there was nothing to send, and nothing to a page that has left', async () => {
    // Arrange
    const reload = vi.fn();
    const stop = onReportsSent(reload);

    // Act: an empty queue
    await sendQueued(ME);

    // Assert
    expect(reload).not.toHaveBeenCalled();

    // Act: the page leaves, then a report goes
    stop();
    await queueReport(report('c-3'));
    await sendQueued(ME);

    // Assert
    expect(reload).not.toHaveBeenCalled();
  });
});
