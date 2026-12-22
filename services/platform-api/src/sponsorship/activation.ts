import { Account, Asset, Keypair, Operation, StrKey, Transaction, TransactionBuilder } from '@stellar/stellar-sdk/base';

const ACTIVATION_TTL_SECONDS = 60;
const MAX_ACTIVATION_XDR_LENGTH = 2_048;

interface WalletIdentity {
  userId: string;
  publicKey: string;
}

interface ActivationConfig {
  /** Trusted server configuration, shared with the ledger and sponsor signer. */
  networkPassphrase: string;
  sponsorAccount: Pick<Account, 'accountId' | 'sequenceNumber'>;
  usdcIssuer: string;
  feePerOperation: number;
}

export interface ActivationIntent {
  userId: string;
  walletPublicKey: string;
  networkPassphrase: string;
  expiresAt: number;
  /** Stellar transaction hash, including the network and the entire unsigned transaction body. */
  transactionHash: string;
  unsignedXdr: string;
}

/**
 * Build an activation intent for a verified wallet that does not yet exist on the ledger.
 * The caller chooses the sponsor, issuer, and fee and must persist the intent before use.
 */
export function buildActivationIntent(
  wallet: WalletIdentity,
  config: ActivationConfig,
  now: number = Date.now(),
): ActivationIntent {
  const { networkPassphrase, sponsorAccount, usdcIssuer, feePerOperation } = config;
  const sponsor = sponsorAccount.accountId();
  if (!StrKey.isValidEd25519PublicKey(wallet.publicKey) ||
      wallet.publicKey === sponsor || wallet.publicKey === usdcIssuer) {
    throw new Error('Invalid wallet for sponsored activation');
  }
  if (!Number.isSafeInteger(feePerOperation) || feePerOperation < 100 || feePerOperation * 4 > 0xffff_ffff) {
    throw new Error('Invalid activation fee per operation');
  }

  const expiresAt = Math.floor(now / 1000) + ACTIVATION_TTL_SECONDS;
  const source = new Account(sponsor, sponsorAccount.sequenceNumber());
  const tx = new TransactionBuilder(source, { fee: String(feePerOperation), networkPassphrase })
    .addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId: wallet.publicKey }))
    .addOperation(Operation.createAccount({ destination: wallet.publicKey, startingBalance: '0' }))
    .addOperation(Operation.changeTrust({ asset: new Asset('USDC', usdcIssuer), source: wallet.publicKey }))
    .addOperation(Operation.endSponsoringFutureReserves({ source: wallet.publicKey }))
    .setTimebounds(0, expiresAt)
    .build();

  return {
    userId: wallet.userId,
    walletPublicKey: wallet.publicKey,
    networkPassphrase,
    expiresAt,
    transactionHash: Buffer.from(tx.hash()).toString('hex'),
    unsignedXdr: tx.toXDR(),
  };
}

/**
 * Verify a wallet-signed reply against the server-stored intent and current verified wallet.
 * The reserve and fee budgets and the sponsor sequence still need to be reserved before signing.
 */
export function verifyActivationReply(
  intent: ActivationIntent,
  wallet: WalletIdentity,
  signedXdr: string,
  now: number = Date.now(),
): Transaction {
  if (wallet.userId !== intent.userId || wallet.publicKey !== intent.walletPublicKey) {
    throw new Error('Activation intent belongs to a different wallet');
  }
  if (Math.floor(now / 1000) >= intent.expiresAt) {
    throw new Error('Activation intent expired');
  }
  if (signedXdr.length > MAX_ACTIVATION_XDR_LENGTH) throw new Error('Invalid activation envelope');

  let tx: ReturnType<typeof TransactionBuilder.fromXDR>;
  try {
    tx = TransactionBuilder.fromXDR(signedXdr, intent.networkPassphrase);
  } catch {
    throw new Error('Invalid activation envelope');
  }

  if (!(tx instanceof Transaction) || tx.toEnvelope().type !== 'envelopeTypeTx') {
    throw new Error('Invalid activation envelope');
  }
  const hash = tx.hash();
  if (Buffer.from(hash).toString('hex') !== intent.transactionHash) {
    throw new Error('Activation transaction does not match the intent');
  }

  const publicKey = Keypair.fromPublicKey(wallet.publicKey);
  const [signature] = tx.signatures;
  if (tx.signatures.length !== 1 || !Buffer.from(signature.hint.toXdrObject()).equals(publicKey.signatureHint()) ||
      !publicKey.verify(hash, signature.signature)) {
    throw new Error('Activation requires the verified wallet signature');
  }
  return tx;
}
