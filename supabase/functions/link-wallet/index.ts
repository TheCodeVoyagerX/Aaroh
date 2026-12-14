// link-wallet: links a Stellar account to the signed-in user's profile after checking a
// SEP-53 signed message (see ../_shared/walletProof.ts).
//
// Request:  POST, Authorization: Bearer <user access token>
//           { publicKey, networkPassphrase, issuedAt, signature }
// Response: 200 { publicKey, aarohId, isPrimary }
//           400 bad input / wrong network, 401 not signed in, 403 bad or expired proof,
//           409 account already linked to another user.
import { createClient } from '@supabase/supabase-js';
import { verifyWalletLink } from '../_shared/walletProof.ts';

const NETWORK_PASSPHRASE =
  Deno.env.get('STELLAR_NETWORK_PASSPHRASE') ?? 'Test SDF Network ; September 2015';

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

const isString = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256;

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json(401, { error: 'not_signed_in' });

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) {
    console.error('link-wallet: missing Supabase environment');
    return json(500, { error: 'server_misconfigured' });
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser();
  const user = userData?.user;
  if (userError || !user) return json(401, { error: 'not_signed_in' });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'invalid_json' });
  }
  const { publicKey, networkPassphrase, issuedAt, signature } = body ?? {};
  if (![publicKey, networkPassphrase, issuedAt, signature].every(isString)) {
    return json(400, { error: 'missing_fields' });
  }
  if (networkPassphrase !== NETWORK_PASSPHRASE) return json(400, { error: 'wrong_network' });

  const problem = verifyWalletLink(
    {
      publicKey: publicKey as string,
      userId: user.id,
      networkPassphrase: networkPassphrase as string,
      issuedAt: issuedAt as string,
    },
    signature as string,
  );
  if (problem) return json(problem === 'invalid_public_key' ? 400 : 403, { error: problem });

  const admin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await admin
    .rpc('link_stellar_account', { p_user_id: user.id, p_public_key: publicKey })
    .single<{ public_key: string; aaroh_id: string; is_primary: boolean }>();
  if (error || !data) {
    if (error?.code === 'P0001') return json(409, { error: 'already_linked' });
    console.error('link-wallet: link failed', error?.code, error?.message);
    return json(500, { error: 'link_failed' });
  }

  return json(200, {
    publicKey: data.public_key,
    aarohId: data.aaroh_id,
    isPrimary: data.is_primary,
  });
});
