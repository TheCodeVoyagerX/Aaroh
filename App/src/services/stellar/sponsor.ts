/**
 * Client for the planned fee-sponsor service. The current Testnet wallet submits directly.
 *
 * The sponsor never sees user keys. It:
 *  - builds + co-signs sponsored account activation (createAccount + USDC trustline),
 *  - wraps user-signed transactions in a fee-bump so users never need XLM,
 *  - runs the testnet USDC faucet.
 */
import { STELLAR_CONFIG } from '../../constants/config';

export class SponsorError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

async function request<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  timeoutMs = 60000
): Promise<T> {
  if (!STELLAR_CONFIG.SPONSOR_URL) {
    throw new SponsorError(0, 'Sponsor service URL is not configured');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${STELLAR_CONFIG.SPONSOR_URL}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new SponsorError(res.status, data.error || `Sponsor error ${res.status}`, data.code);
    }
    return data as T;
  } catch (error: any) {
    if (error?.name === 'AbortError') {
      throw new SponsorError(0, 'Request timed out. Please try again.', 'timeout');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export interface ActivationResponse {
  status: 'active' | 'needs_signature';
  xdr?: string; // sponsor-signed tx, user must add their signature
}

export interface SubmitResponse {
  hash: string;
  ledger: number;
  successful: boolean;
}

export interface FaucetStatus {
  canClaim: boolean;
  secondsUntilNextClaim: number;
  amount: string;
}

export const sponsorApi = {
  requestActivation: (publicKey: string) =>
    request<ActivationResponse>('POST', '/accounts/activate', { publicKey }),
  submitActivation: (xdr: string) =>
    request<SubmitResponse>('POST', '/accounts/submit', { xdr }),
  submitTransaction: (xdr: string) => request<SubmitResponse>('POST', '/tx/submit', { xdr }),
  faucetStatus: (publicKey: string) => request<FaucetStatus>('GET', `/faucet/${publicKey}`),
  claimFaucet: (publicKey: string) =>
    request<SubmitResponse & { amount: string }>('POST', '/faucet', { publicKey }),
};
