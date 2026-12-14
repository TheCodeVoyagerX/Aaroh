import { STELLAR_CONFIG, type StellarNetwork } from '../constants/config';
import { isValidStellarAddress } from '../services/stellar/keys';
import { isStellarAmount } from './currency';

export interface PaymentQRData {
  type: 'aaroh';
  network: StellarNetwork;
  asset: 'USDC';
  issuer: string;
  recipient: string;
  amount: string;
  name: string;
  note?: string;
}

export function generatePaymentQR(payment: Pick<PaymentQRData, 'recipient' | 'amount' | 'name' | 'note'>): string {
  return JSON.stringify({
    ...payment,
    type: 'aaroh',
    network: STELLAR_CONFIG.NETWORK,
    asset: STELLAR_CONFIG.ASSET_CODE,
    issuer: STELLAR_CONFIG.ASSET_ISSUER,
  });
}

export function parsePaymentQR(qrString: string): PaymentQRData | null {
  try {
    const data = JSON.parse(qrString);
    const recipient = data?.recipient;
    if (
      data?.type !== 'aaroh' ||
      data.network !== STELLAR_CONFIG.NETWORK ||
      data.asset !== STELLAR_CONFIG.ASSET_CODE ||
      data.issuer !== STELLAR_CONFIG.ASSET_ISSUER ||
      typeof recipient !== 'string' ||
      !isValidStellarAddress(recipient) ||
      !isStellarAmount(data.amount) ||
      typeof data.name !== 'string' ||
      !data.name.trim() ||
      data.merchantId !== undefined ||
      (data.note !== undefined && typeof data.note !== 'string')
    ) return null;

    const { network, asset, issuer, amount, name, note } = data;
    return { type: 'aaroh', network, asset, issuer, recipient, amount, name, note };
  } catch {
    return null;
  }
}
