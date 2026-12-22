const FIRST_DELAY_AFTER = 5;
const FIRST_DELAY_MS = 30_000;
const MAX_DELAY_MS = 15 * 60_000;
const MAX_FAILURES = FIRST_DELAY_AFTER + Math.ceil(Math.log2(MAX_DELAY_MS / FIRST_DELAY_MS));

export class WalletPinLockedError extends Error {
  readonly retryAfterMs: number;

  constructor(retryAfterMs: number) {
    const seconds = Math.ceil(retryAfterMs / 1000);
    const count = seconds < 60 ? seconds : Math.ceil(seconds / 60);
    const unit = seconds < 60 ? 'second' : 'minute';
    super(`Too many incorrect PIN attempts. Try again in ${count} ${unit}${count === 1 ? '' : 's'}.`);
    this.name = 'WalletPinLockedError';
    this.retryAfterMs = retryAfterMs;
  }
}

interface AttemptState {
  failures: number;
  retryAt: number;
}

interface AttemptStore {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  clear(): Promise<void>;
}

function parseState(value: string | null): AttemptState {
  if (value === null) return { failures: 0, retryAt: 0 };

  const state = JSON.parse(value) as Partial<AttemptState> | null;
  if (!state || typeof state.failures !== 'number' || typeof state.retryAt !== 'number' ||
      !Number.isInteger(state.failures) || state.failures < 1 || state.failures > MAX_FAILURES ||
      !Number.isSafeInteger(state.retryAt) || state.retryAt < 0) {
    throw new Error('Wallet PIN attempt history is unavailable. Recover the wallet to reset it.');
  }
  return { failures: state.failures, retryAt: state.retryAt };
}

export function createPinAttemptGate(store: AttemptStore, now = Date.now) {
  let queue = Promise.resolve();

  /** Serialize PIN verification and wallet writes, including recovery and clearing. */
  function exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(operation);
    queue = result.then(() => undefined, () => undefined);
    return result;
  }

  /** Call while holding the wallet lock. Charge the attempt before trying the PIN. */
  async function verify<T>(check: () => Promise<T | null>): Promise<T | null> {
    const state = parseState(await store.read());
    const time = now();
    if (state.retryAt > time) throw new WalletPinLockedError(state.retryAt - time);

    const failures = Math.min(state.failures + 1, MAX_FAILURES);
    const delay = failures < FIRST_DELAY_AFTER
      ? 0
      : Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** (failures - FIRST_DELAY_AFTER));
    await store.write(JSON.stringify({ failures, retryAt: delay ? time + delay : 0 }));

    const result = await check();
    if (result !== null) {
      await store.clear();
    } else if (delay > 0) {
      throw new WalletPinLockedError(Math.max(1, time + delay - now()));
    }
    return result;
  }

  return { exclusive, verify };
}
