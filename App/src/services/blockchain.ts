import { Account, Asset, BASE_FEE, Operation, TransactionBuilder } from '@stellar/stellar-sdk/base';
import { STELLAR_CONFIG } from '../constants/config';
import {
  findAssetBalance,
  fundTestnetAccount,
  getTransaction,
  getTransactionPayments,
  loadAccount,
  submitTransaction,
} from './stellar/horizon';
import { isValidStellarAddress } from './stellar/keys';
import { isStellarAmount } from '../utils/currency';
import type { StellarWallet } from './wallet';

const usdc = new Asset(STELLAR_CONFIG.ASSET_CODE, STELLAR_CONFIG.ASSET_ISSUER);

function requireTestnet() {
  if (STELLAR_CONFIG.NETWORK !== 'testnet') {
    throw new Error('This build supports transactions on Stellar Testnet only.');
  }
}

function transactionFor(account: { account_id: string; sequence: string }) {
  return new TransactionBuilder(new Account(account.account_id, account.sequence), {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_CONFIG.NETWORK_PASSPHRASE,
  }).setTimeout(60);
}

function usdcBalance(account: Awaited<ReturnType<typeof loadAccount>>) {
  return findAssetBalance(account, usdc.getCode(), STELLAR_CONFIG.ASSET_ISSUER);
}

export async function getTokenBalance(address: string): Promise<string> {
  if (!isValidStellarAddress(address)) throw new Error('Invalid Stellar wallet address.');
  return usdcBalance(await loadAccount(address))?.balance ?? '0';
}

export async function prepareTestnetWallet(wallet: StellarWallet): Promise<void> {
  requireTestnet();
  let account = await loadAccount(wallet.address);
  if (!account) {
    const funded = await fundTestnetAccount(wallet.address);
    account = await loadAccount(wallet.address);
    if (!account) {
      throw new Error(funded
        ? 'Wallet activation is still indexing. Try again in a few seconds.'
        : 'Friendbot could not activate this wallet. Try again shortly.');
    }
  }
  if (usdcBalance(account)) return;

  const tx = transactionFor(account).addOperation(Operation.changeTrust({ asset: usdc })).build();
  tx.sign(wallet.keypair);
  await submitTransaction(tx);
}

export async function transferTokens(
  wallet: StellarWallet,
  destination: string,
  amount: string,
): Promise<string> {
  requireTestnet();
  if (!isValidStellarAddress(destination) || destination === wallet.address) {
    throw new Error('Enter a different, valid Stellar account address.');
  }
  if (!isStellarAmount(amount) || Number(amount) <= 0) {
    throw new Error('Enter a positive USDC amount with at most seven decimal places.');
  }

  const [source, recipient] = await Promise.all([loadAccount(wallet.address), loadAccount(destination)]);
  if (!source || !usdcBalance(source)) {
    throw new Error('Set up your Stellar wallet and enable USDC from the home screen first.');
  }
  if (!usdcBalance(recipient) && destination !== usdc.getIssuer()) {
    throw new Error('The recipient must activate their Stellar account and enable USDC first.');
  }

  const tx = transactionFor(source)
    .addOperation(Operation.payment({ destination, asset: usdc, amount }))
    .build();
  tx.sign(wallet.keypair);
  return (await submitTransaction(tx)).hash;
}

export async function getTransactionStatus(hash: string): Promise<'success' | 'failed' | 'pending'> {
  if (!/^[a-f0-9]{64}$/i.test(hash)) return 'pending';
  const transaction = await getTransaction(hash);
  if (!transaction) return 'pending';
  return transaction.successful ? 'success' : 'failed';
}

/** Converts a decimal amount ("1.5", 1.5, "1.5000000") to stroops for exact comparison. */
export function toStroops(amount: string | number): bigint | null {
  const text = typeof amount === 'number' ? amount.toFixed(7) : amount.trim();
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(text);
  if (!match) return null;
  return BigInt(match[1]) * 10_000_000n + BigInt((match[2] ?? '').padEnd(7, '0'));
}

export type PaymentCheck = 'verified' | 'pending' | 'invalid';

/**
 * Confirms on-chain that a transaction contains a successful USDC payment with exactly
 * these parties and amount. Used for transfers recorded by someone else (incoming).
 */
export async function verifyPayment(claim: {
  tx_hash: string;
  from_address: string;
  to_address: string;
  amount: string | number;
}): Promise<PaymentCheck> {
  if (!/^[a-f0-9]{64}$/i.test(claim.tx_hash)) return 'invalid';
  const expected = toStroops(claim.amount);
  if (expected === null) return 'invalid';
  const payments = await getTransactionPayments(claim.tx_hash.toLowerCase());
  if (!payments) return 'pending';
  const match = payments.some((p) =>
    p.type === 'payment' &&
    p.transaction_successful === true &&
    p.from === claim.from_address &&
    p.to === claim.to_address &&
    p.asset_code === STELLAR_CONFIG.ASSET_CODE &&
    p.asset_issuer === STELLAR_CONFIG.ASSET_ISSUER &&
    p.amount !== undefined &&
    toStroops(p.amount) === expected);
  return match ? 'verified' : 'invalid';
}
