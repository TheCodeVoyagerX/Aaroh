-- Security tests for supabase/migrations. Plain SQL: any failed check raises and stops the run.
-- Run against a database with the migrations applied:
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls.test.sql
-- Everything runs in one transaction and is rolled back.

begin;

-- Fixed test identities.
--   A = 00000000-0000-0000-0000-00000000000a, wallet KA
--   B = 00000000-0000-0000-0000-00000000000b, wallet KB
--   C = 00000000-0000-0000-0000-00000000000c, no wallet
insert into auth.users (id, aud, role, phone)
values
  ('00000000-0000-0000-0000-00000000000a', 'authenticated', 'authenticated', '910000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'authenticated', 'authenticated', '910000000002'),
  ('00000000-0000-0000-0000-00000000000c', 'authenticated', 'authenticated', '910000000003');

-- 1. Sign-up creates an empty profile with server defaults.
do $$
begin
  if (select count(*) from public.profiles where id in (
        '00000000-0000-0000-0000-00000000000a',
        '00000000-0000-0000-0000-00000000000b',
        '00000000-0000-0000-0000-00000000000c')) <> 3 then
    raise exception 'TEST FAILED: profiles were not created on sign-up';
  end if;
  if exists (select 1 from public.profiles where kyc_tier <> 0) then
    raise exception 'TEST FAILED: new profile has a non-zero KYC tier';
  end if;
end $$;

-- 2. Wallet linking (service role path).
set local role service_role;
select public.link_stellar_account('00000000-0000-0000-0000-00000000000a',
  'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6');
select public.link_stellar_account('00000000-0000-0000-0000-00000000000b',
  'GBAW5XGWORWVFE2XTJYDTLDHXTY2Q2MO73HYCGB3XMFMQ562Q2W2GJQX');
-- Re-linking the same key to the same user is idempotent.
select public.link_stellar_account('00000000-0000-0000-0000-00000000000a',
  'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6');
-- A second key for A is not primary.
select public.link_stellar_account('00000000-0000-0000-0000-00000000000a',
  'GC3MMSXBWHL6CPOAVERSJITX7BH76YU252WGLUOM5CJX3E7UCYZBTPJQ');
do $$
begin
  begin
    perform public.link_stellar_account('00000000-0000-0000-0000-00000000000b',
      'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6');
    raise exception 'TEST FAILED: a key linked to A was re-linked to B';
  exception when raise_exception then
    if sqlerrm like 'TEST FAILED%' then raise; end if;
  end;
end $$;
reset role;

do $$
begin
  if (select count(*) from public.stellar_accounts
      where user_id = '00000000-0000-0000-0000-00000000000a' and is_primary) <> 1 then
    raise exception 'TEST FAILED: A should have exactly one primary account';
  end if;
  if (select aaroh_id from public.stellar_accounts
      where public_key = 'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6')
     <> 'aaroh-drxe2bquc3az' then
    raise exception 'TEST FAILED: aaroh_id is not derived from the key';
  end if;
end $$;

-- 3. anon can read and call nothing.
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
do $$
begin
  begin
    perform 1 from public.profiles;
    raise exception 'TEST FAILED: anon read profiles';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.transfers;
    raise exception 'TEST FAILED: anon read transfers';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.stellar_accounts;
    raise exception 'TEST FAILED: anon read stellar_accounts';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.lookup_accounts(array['aaroh-drxe2bquc3az']);
    raise exception 'TEST FAILED: anon called lookup_accounts';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 4. User A: own rows only, protected columns stay read-only.
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000000a","role":"authenticated"}', true);
do $$
declare
  n int;
begin
  if (select count(*) from public.profiles) <> 1 then
    raise exception 'TEST FAILED: A can see other profiles';
  end if;
  update public.profiles set display_name = 'Asha', avatar_path =
    '00000000-0000-0000-0000-00000000000a/avatar-1.jpg';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'TEST FAILED: A could not update own profile'; end if;

  begin
    update public.profiles set kyc_tier = 3;
    raise exception 'TEST FAILED: A raised own KYC tier';
  exception when insufficient_privilege then null;
  end;

  begin
    update public.profiles set avatar_path = '00000000-0000-0000-0000-00000000000b/x.jpg';
    raise exception 'TEST FAILED: A pointed avatar at another user''s folder';
  exception when check_violation then null;
  end;

  update public.profiles set display_name = 'hacked'
    where id = '00000000-0000-0000-0000-00000000000b';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'TEST FAILED: A updated B''s profile'; end if;

  if (select count(*) from public.stellar_accounts) <> 2 then
    raise exception 'TEST FAILED: A should see exactly own two accounts';
  end if;

  begin
    insert into public.stellar_accounts (public_key, user_id)
    values ('G' || repeat('A', 55),
            '00000000-0000-0000-0000-00000000000a');
    raise exception 'TEST FAILED: A inserted a wallet link directly';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.link_stellar_account('00000000-0000-0000-0000-00000000000a',
      'G' || repeat('A', 55));
    raise exception 'TEST FAILED: A called link_stellar_account';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 5. Transfers: A records a payment from own wallet only.
insert into public.transfers (reference, tx_hash, from_address, to_address, amount, note, status)
values ('TXN-AB12CD34', repeat('a', 64),
  'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6',
  'GBAW5XGWORWVFE2XTJYDTLDHXTY2Q2MO73HYCGB3XMFMQ562Q2W2GJQX', 1.5, 'lunch', 'pending');

do $$
declare
  n int;
begin
  if (select user_id from public.transfers where tx_hash = repeat('a', 64))
     <> '00000000-0000-0000-0000-00000000000a' then
    raise exception 'TEST FAILED: transfer user_id did not default to auth.uid()';
  end if;

  begin
    insert into public.transfers (reference, tx_hash, from_address, to_address, amount)
    values ('TXN-ZZ12CD34', repeat('b', 64),
      'GBAW5XGWORWVFE2XTJYDTLDHXTY2Q2MO73HYCGB3XMFMQ562Q2W2GJQX',
      'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6', 1);
    raise exception 'TEST FAILED: A recorded a payment from B''s wallet';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.transfers (user_id, reference, tx_hash, from_address, to_address, amount)
    values ('00000000-0000-0000-0000-00000000000b', 'TXN-ZZ12CD35', repeat('c', 64),
      'GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6',
      'GBAW5XGWORWVFE2XTJYDTLDHXTY2Q2MO73HYCGB3XMFMQ562Q2W2GJQX', 1);
    raise exception 'TEST FAILED: A set user_id on a transfer';
  exception when insufficient_privilege then null;
  end;

  update public.transfers set status = 'success', confirmed_at = now()
    where tx_hash = repeat('a', 64);
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'TEST FAILED: A could not update own transfer status'; end if;

  begin
    update public.transfers set amount = 1000 where tx_hash = repeat('a', 64);
    raise exception 'TEST FAILED: A changed a transfer amount';
  exception when insufficient_privilege then null;
  end;

  begin
    delete from public.transfers where tx_hash = repeat('a', 64);
    raise exception 'TEST FAILED: A deleted a transfer';
  exception when insufficient_privilege then null;
  end;

  -- Directory: exact match only, capped batch size.
  if (select display_name from public.lookup_accounts(array['AAROH-DRXE2BQUC3AZ'])) <> 'Asha' then
    raise exception 'TEST FAILED: lookup by Aaroh ID failed';
  end if;
  if (select count(*) from public.lookup_accounts(array['aaroh-'])) <> 0 then
    raise exception 'TEST FAILED: lookup matched a partial ID';
  end if;
  if (select count(*) from public.lookup_accounts(
        array_fill('GBAW5XGWORWVFE2XTJYDTLDHXTY2Q2MO73HYCGB3XMFMQ562Q2W2GJQX'::text, array[51]))) <> 0 then
    raise exception 'TEST FAILED: lookup accepted more than 50 queries';
  end if;
end $$;

-- 6. B (recipient) sees A's transfer but cannot change it; C sees nothing.
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000000b","role":"authenticated"}', true);
do $$
declare
  n int;
begin
  if (select count(*) from public.transfers) <> 1 then
    raise exception 'TEST FAILED: recipient B cannot see the incoming transfer';
  end if;
  update public.transfers set status = 'failed';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'TEST FAILED: recipient B updated the sender''s transfer'; end if;
  if (select count(*) from public.profiles) <> 1 then
    raise exception 'TEST FAILED: B can see other profiles';
  end if;
end $$;

select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-00000000000c","role":"authenticated"}', true);
do $$
begin
  if (select count(*) from public.transfers) <> 0 then
    raise exception 'TEST FAILED: C can see a transfer between A and B';
  end if;
  if (select count(*) from public.stellar_accounts) <> 0 then
    raise exception 'TEST FAILED: C can see other users'' wallets';
  end if;
end $$;

-- 7. Avatars: writes only inside the caller's own folder.
do $$
begin
  insert into storage.objects (bucket_id, name)
  values ('avatars', '00000000-0000-0000-0000-00000000000c/avatar.jpg');
  begin
    insert into storage.objects (bucket_id, name)
    values ('avatars', '00000000-0000-0000-0000-00000000000a/avatar.jpg');
    raise exception 'TEST FAILED: C uploaded into A''s avatar folder';
  exception when insufficient_privilege then null;
  end;
end $$;

reset role;
select 'ALL DATABASE SECURITY TESTS PASSED' as result;
rollback;
