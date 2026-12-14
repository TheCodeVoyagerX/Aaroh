/**
 * Minimal Horizon REST client (fetch-based, React Native friendly).
 * Submits locally signed classic Stellar transactions.
 */
import { Buffer } from 'buffer';
import type { Transaction } from '@stellar/stellar-sdk/base';
import { STELLAR_CONFIG } from '../../constants/config';

export interface HorizonBalance {
  asset_type: 'native' | 'credit_alphanum4' | 'credit_alphanum12' | 'liquidity_pool_shares';
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
}

export interface HorizonAccount {
  id: string;
  account_id: string;
  sequence: string;
  balances: HorizonBalance[];
  sponsor?: string;
  num_sponsoring: number;
  num_sponsored: number;
}

export interface HorizonTransaction {
  id: string;
  hash: string;
  successful: boolean;
  ledger: number;
  created_at: string;
}

export class HorizonError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export class SubmissionUnconfirmedError extends Error {
  constructor(public hash: string) {
    super('Stellar has not confirmed this payment. Check the transaction before sending again.');
  }
}

async function get<T>(path: string, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${STELLAR_CONFIG.HORIZON_URL}${path}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new HorizonError(res.status, `Horizon ${res.status} for ${path}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Returns null if the account does not exist on-chain yet (not activated). */
export async function loadAccount(address: string): Promise<HorizonAccount | null> {
  try {
    return await get<HorizonAccount>(`/accounts/${address}`);
  } catch (error) {
    if (error instanceof HorizonError && error.status === 404) return null;
    throw error;
  }
}

/** Returns null while the transaction is unknown to Horizon (pending or never submitted). */
export async function getTransaction(hash: string): Promise<HorizonTransaction | null> {
  try {
    return await get<HorizonTransaction>(`/transactions/${hash}`);
  } catch (error) {
    if (error instanceof HorizonError && error.status === 404) return null;
    throw error;
  }
}

export interface HorizonPayment {
  type: string;
  from?: string;
  to?: string;
  asset_type?: string;
  asset_code?: string;
  asset_issuer?: string;
  amount?: string;
  transaction_successful?: boolean;
}

/** Payment operations of one transaction. Returns null while the transaction is unknown. */
export async function getTransactionPayments(hash: string): Promise<HorizonPayment[] | null> {
  try {
    const page = await get<{ _embedded: { records: HorizonPayment[] } }>(
      `/transactions/${hash}/payments?limit=200&include_failed=true`,
    );
    return page._embedded.records;
  } catch (error) {
    if (error instanceof HorizonError && error.status === 404) return null;
    throw error;
  }
}

export function findAssetBalance(
  account: HorizonAccount | null,
  code: string,
  issuer: string
): HorizonBalance | undefined {
  return account?.balances.find(
    (b) => b.asset_code === code && b.asset_issuer === issuer
  );
}

export async function submitTransaction(tx: Transaction): Promise<HorizonTransaction> {
  const hash = Buffer.from(tx.hash()).toString('hex');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const response = await fetch(`${STELLAR_CONFIG.HORIZON_URL}/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: `tx=${encodeURIComponent(tx.toXDR())}`,
      signal: controller.signal,
    });
    if (response.ok) {
      const result: HorizonTransaction = await response.json();
      if (result.successful && result.hash === hash) return result;
    } else if (response.status === 400) {
      const details = await response.json().catch(() => null);
      const codes = details?.extras?.result_codes;
      const code = codes?.operations?.find((operation: string) => operation !== 'op_success') ?? codes?.transaction;
      throw new HorizonError(400, code ? `Stellar rejected the transaction (${code}).` : 'Stellar rejected the transaction.');
    }
  } catch (error) {
    if (error instanceof HorizonError) throw error;
  } finally {
    clearTimeout(timer);
  }

  const result = await getTransaction(hash).catch(() => null);
  if (result?.successful) return result;
  if (result) throw new Error('Stellar rejected the transaction.');
  throw new SubmissionUnconfirmedError(hash);
}

export async function fundTestnetAccount(address: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(`https://friendbot.stellar.org/?addr=${address}`, { signal: controller.signal });
    return response.ok;
  } finally {
    clearTimeout(timer);
  }
}
