import { Networks } from '@stellar/stellar-sdk/base';

export type StellarNetwork = 'testnet' | 'public';

const NETWORK: StellarNetwork =
  process.env.EXPO_PUBLIC_STELLAR_NETWORK === 'public' ? 'public' : 'testnet';

// Circle USDC issuers (https://developers.circle.com/stablecoins/usdc-contract-addresses)
const USDC_ISSUERS: Record<StellarNetwork, string> = {
  testnet: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  public: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
};

const DEFAULT_HORIZON: Record<StellarNetwork, string> = {
  testnet: 'https://horizon-testnet.stellar.org',
  public: 'https://horizon.stellar.org',
};

// Stellar configuration (single source of truth for the app)
export const STELLAR_CONFIG = {
  NETWORK,
  NETWORK_NAME: NETWORK === 'public' ? 'Stellar Mainnet' : 'Stellar Testnet',
  NETWORK_PASSPHRASE: NETWORK === 'public' ? Networks.PUBLIC : Networks.TESTNET,
  HORIZON_URL: (process.env.EXPO_PUBLIC_HORIZON_URL || DEFAULT_HORIZON[NETWORK]).replace(/\/+$/, ''),
  /** Fee-sponsor service: activates accounts and pays all network fees (fee-bump). */
  SPONSOR_URL: (process.env.EXPO_PUBLIC_SPONSOR_URL || '').replace(/\/+$/, ''),
  /** On-chain settlement asset (non-custodial, USDC on Stellar). */
  ASSET_CODE: 'USDC',
  ASSET_ISSUER: process.env.EXPO_PUBLIC_USDC_ISSUER || USDC_ISSUERS[NETWORK],
  ASSET_DECIMALS: 7,
  EXPLORER_URL: `https://stellar.expert/explorer/${NETWORK}`,
};

export const explorerTxUrl = (hash: string) => `${STELLAR_CONFIG.EXPLORER_URL}/tx/${hash}`;
export const explorerAccountUrl = (address: string) =>
  `${STELLAR_CONFIG.EXPLORER_URL}/account/${address}`;
