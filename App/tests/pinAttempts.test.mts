import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPinAttemptGate, WalletPinLockedError } from '../src/services/pinAttempts.ts';

function fixture() {
  let persisted: string | null = null;
  let time = 100_000;
  const store = {
    read: async () => persisted,
    write: async (value: string) => { persisted = value; },
    clear: async () => { persisted = null; },
  };
  return {
    newGate: () => createPinAttemptGate(store, () => time),
    advance: (ms: number) => { time += ms; },
    saved: () => persisted,
    store,
  };
}

const badPin = async () => null;
const correctPin = async () => 'unlocked';

test('the fifth failure locks all PIN checks, including after a restart', async () => {
  const environment = fixture();
  const gate = environment.newGate();
  for (let i = 0; i < 4; i++) {
    assert.equal(await gate.exclusive(() => gate.verify(badPin)), null);
  }
  await assert.rejects(gate.exclusive(() => gate.verify(badPin)),
    (err) => err instanceof WalletPinLockedError && err.retryAfterMs === 30_000);

  const restarted = environment.newGate();
  environment.advance(29_999);
  await assert.rejects(restarted.exclusive(() => restarted.verify(async () => {
    assert.fail('An active lock should block PIN verification');
  })), (err) => err instanceof WalletPinLockedError && err.retryAfterMs === 1);

  environment.advance(1);
  assert.equal(await restarted.exclusive(() => restarted.verify(correctPin)), 'unlocked');
  assert.equal(environment.saved(), null);
  assert.equal(await restarted.exclusive(() => restarted.verify(badPin)), null);
});

test('queued attempts share the same counter and retries increase to a bounded delay', async () => {
  const environment = fixture();
  const gate = environment.newGate();
  let checks = 0;
  const queued = Array.from({ length: 8 }, () => gate.exclusive(() => gate.verify(async () => {
    checks++;
    return null;
  })));
  const results = await Promise.allSettled(queued);
  assert.equal(checks, 5);
  assert.equal(results.filter((result) => result.status === 'rejected').length, 4);

  for (const delay of [30_000, 60_000, 120_000, 240_000, 480_000, 900_000]) {
    environment.advance(delay);
    await assert.rejects(gate.exclusive(() => gate.verify(badPin)),
      (err) => err instanceof WalletPinLockedError && err.retryAfterMs === Math.min(delay * 2, 900_000));
  }
});

test('an interrupted PIN check consumes its attempt and a failed write never checks the PIN', async () => {
  const environment = fixture();
  const gate = environment.newGate();
  await assert.rejects(gate.exclusive(() => gate.verify(async () => {
    assert.equal(JSON.parse(environment.saved() ?? '').failures, 1);
    throw new Error('interrupted');
  })), /interrupted/);

  const brokenStorage = createPinAttemptGate({
    ...environment.store,
    write: async () => { throw new Error('storage unavailable'); },
  });
  await assert.rejects(brokenStorage.exclusive(() => brokenStorage.verify(async () => {
    assert.fail('A PIN check needs a durable attempt record');
  })), /storage unavailable/);
});
