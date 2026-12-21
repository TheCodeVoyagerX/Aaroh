import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { Keypair } from '@stellar/stellar-sdk/base';
import { signWalletLink } from '../functions/_shared/walletProof.ts';

const localApiUrl = 'http://127.0.0.1:54321';
const networkPassphrase = 'Test SDF Network ; September 2015';

async function signIn(phone: string, publishableKey: string) {
  const client = createClient(localApiUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(15_000) }),
    },
  });

  const { error: otpError } = await client.auth.signInWithOtp({ phone });
  assert.equal(otpError, null, `Request OTP: ${otpError?.message ?? ''}`);

  const { data, error } = await client.auth.verifyOtp({ phone, token: '123456', type: 'sms' });
  assert.equal(error, null, `Verify OTP: ${error?.message ?? ''}`);
  assert.ok(data.user && data.session, 'OTP verification created an authenticated session');
  return { client, userId: data.user.id };
}

async function linkWallet({ client, userId }: Awaited<ReturnType<typeof signIn>>, fixture: number) {
  // Stable, public test seeds keep repeated runs from adding extra wallets to the local accounts.
  const wallet = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(fixture));
  const claim = {
    publicKey: wallet.publicKey(),
    userId,
    networkPassphrase,
    issuedAt: new Date().toISOString(),
  };
  const signature = signWalletLink(wallet, claim);
  const { data, error } = await client.functions.invoke<{ publicKey: string; aarohId: string }>(
    'link-wallet',
    {
      body: { ...claim, signature },
    },
  );
  assert.equal(error, null, `Link wallet: ${error?.message ?? ''}`);
  assert.ok(data, 'Wallet link returned a result');
  assert.equal(data.publicKey, wallet.publicKey());
  assert.match(data.aarohId, /^aaroh-[a-z2-7]{12}$/);
  return data;
}

Deno.test('phone OTP, two wallet links, and recipient lookup by Aaroh ID', async () => {
  const publishableKey = Deno.env.get('SUPABASE_TEST_PUBLISHABLE_KEY');
  assert.ok(publishableKey, 'Set SUPABASE_TEST_PUBLISHABLE_KEY from local supabase status');

  const sender = await signIn('+911234567890', publishableKey);
  const recipient = await signIn('+911234567891', publishableKey);
  assert.notEqual(sender.userId, recipient.userId);

  const senderWallet = await linkWallet(sender, 1);
  const recipientWallet = await linkWallet(recipient, 2);
  assert.deepEqual(await linkWallet(sender, 1), senderWallet);

  const { data: ownWallets, error: accountError } = await sender.client
    .from('stellar_accounts')
    .select('public_key')
    .in('public_key', [senderWallet.publicKey, recipientWallet.publicKey]);
  assert.equal(accountError, null);
  assert.deepEqual(ownWallets, [{ public_key: senderWallet.publicKey }]);

  const { data: matches, error: lookupError } = await sender.client.rpc('lookup_accounts', {
    p_queries: [recipientWallet.aarohId],
  });
  assert.equal(lookupError, null);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].public_key, recipientWallet.publicKey);
});
