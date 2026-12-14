-- Aaroh core schema (fresh project).
--
-- Rules (docs/07-data-model.md):
--   * The chain is the source of truth for balances and payments. These tables are an index.
--   * The anon role has no access to anything. Every user table has RLS keyed on auth.uid().
--   * Clients write only the columns granted below. Server-only state (KYC tier, wallet links)
--     is written by the service role through SECURITY DEFINER functions.
--   * No PINs, PIN hashes, mnemonics, secret keys or phone numbers are stored here.
--     The phone number lives only in auth.users.

-- ---------------------------------------------------------------------------
-- Secure defaults: new objects in public are not exposed until granted explicitly.
-- ---------------------------------------------------------------------------
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- profiles: one row per auth user, created by a trigger on sign-up.
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text
    check (display_name is null or char_length(btrim(display_name)) between 1 and 60),
  -- Object path inside the public "avatars" bucket; always under the owner's folder.
  avatar_path text
    check (avatar_path is null or avatar_path ~ ('^' || id::text || '/[A-Za-z0-9._-]{1,80}$')),
  language text not null default 'en'
    check (language in ('en', 'hi', 'bn', 'ta', 'te', 'mr', 'gu', 'kn', 'ml', 'pa')),
  kyc_tier smallint not null default 0 check (kyc_tier between 0 and 3),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function private.touch_updated_at();

create function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- ---------------------------------------------------------------------------
-- stellar_accounts: wallets a user has proven they control (SEP-53 signed message,
-- verified by the link-wallet Edge Function). Clients can read their own rows only.
-- ---------------------------------------------------------------------------
create table public.stellar_accounts (
  public_key text primary key check (public_key ~ '^G[A-Z2-7]{55}$'),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Public payment handle, derived from the key so it can never be spoofed or squatted.
  aaroh_id text generated always as ('aaroh-' || lower(substr(public_key, 2, 12))) stored unique,
  is_primary boolean not null default false,
  verified_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index stellar_accounts_user_id_idx on public.stellar_accounts (user_id);
create unique index stellar_accounts_one_primary_idx
  on public.stellar_accounts (user_id) where is_primary;

-- Called only by the service role after the signature has been verified.
create function public.link_stellar_account(p_user_id uuid, p_public_key text)
returns public.stellar_accounts
language plpgsql
security definer
set search_path = ''
as $$
declare
  linked public.stellar_accounts;
begin
  insert into public.stellar_accounts (public_key, user_id, is_primary)
  values (
    p_public_key,
    p_user_id,
    not exists (
      select 1 from public.stellar_accounts
      where user_id = p_user_id and is_primary
    )
  )
  on conflict (public_key) do nothing;

  select * into linked from public.stellar_accounts where public_key = p_public_key;
  if linked.user_id <> p_user_id then
    raise exception 'stellar account is linked to another user'
      using errcode = 'P0001';
  end if;
  return linked;
end;
$$;

-- ---------------------------------------------------------------------------
-- transfers: the sender's record of a classic USDC payment, plus the note shown to
-- the recipient. Clients must still confirm every row against Horizon before
-- trusting it, because the sender writes it.
-- ---------------------------------------------------------------------------
create table public.transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  reference text not null check (reference ~ '^TXN-[A-Z0-9]{8}$'),
  tx_hash text not null check (tx_hash ~ '^[0-9a-f]{64}$'),
  from_address text not null check (from_address ~ '^G[A-Z2-7]{55}$'),
  to_address text not null check (to_address ~ '^G[A-Z2-7]{55}$'),
  asset_code text not null default 'USDC' check (asset_code ~ '^[A-Za-z0-9]{1,12}$'),
  asset_issuer text check (asset_issuer is null or asset_issuer ~ '^G[A-Z2-7]{55}$'),
  amount numeric(20, 7) not null check (amount > 0),
  note text check (note is null or char_length(note) <= 140),
  recipient_name text check (recipient_name is null or char_length(recipient_name) <= 60),
  status text not null default 'pending' check (status in ('pending', 'success', 'failed')),
  failure_reason text check (failure_reason is null or char_length(failure_reason) <= 200),
  submitted_at timestamptz not null default now(),
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint transfers_distinct_parties check (from_address <> to_address),
  constraint transfers_user_tx_unique unique (user_id, tx_hash)
);

create index transfers_user_created_idx on public.transfers (user_id, created_at desc);
create index transfers_to_created_idx on public.transfers (to_address, created_at desc);

create trigger transfers_touch_updated_at
  before update on public.transfers
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Directory: exact-match lookup by Aaroh ID or public key. No listing, no phone search.
-- ---------------------------------------------------------------------------
create function public.lookup_accounts(p_queries text[])
returns table (public_key text, aaroh_id text, display_name text, avatar_path text)
language sql
stable
security definer
set search_path = ''
as $$
  select sa.public_key, sa.aaroh_id, p.display_name, p.avatar_path
  from public.stellar_accounts sa
  join public.profiles p on p.id = sa.user_id
  where (select auth.uid()) is not null
    and cardinality(p_queries) <= 50
    and (sa.public_key = any (p_queries) or sa.aaroh_id = any (
      select lower(q) from unnest(p_queries) as q
    ));
$$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.stellar_accounts enable row level security;
alter table public.transfers enable row level security;

create policy "profiles: owner reads" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "profiles: owner updates" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

create policy "stellar_accounts: owner reads" on public.stellar_accounts
  for select to authenticated using (user_id = (select auth.uid()));

create policy "transfers: sender or recipient reads" on public.transfers
  for select to authenticated using (
    user_id = (select auth.uid())
    or to_address in (
      select sa.public_key from public.stellar_accounts sa where sa.user_id = (select auth.uid())
    )
  );
create policy "transfers: sender records own payment" on public.transfers
  for insert to authenticated with check (
    user_id = (select auth.uid())
    and from_address in (
      select sa.public_key from public.stellar_accounts sa where sa.user_id = (select auth.uid())
    )
  );
create policy "transfers: sender updates status" on public.transfers
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Grants: the minimum each role needs. Column lists keep server-only fields read-only.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

grant select on public.profiles to authenticated;
grant update (display_name, avatar_path, language) on public.profiles to authenticated;

grant select on public.stellar_accounts to authenticated;

grant select on public.transfers to authenticated;
grant insert (
  reference, tx_hash, from_address, to_address, asset_code, asset_issuer, amount,
  note, recipient_name, status, failure_reason, submitted_at, confirmed_at
) on public.transfers to authenticated;
grant update (status, failure_reason, confirmed_at) on public.transfers to authenticated;

grant execute on function public.lookup_accounts(text[]) to authenticated;
grant execute on function public.link_stellar_account(uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Storage: public avatars, written only inside the owner's folder.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "avatars: owner reads" on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: owner uploads" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: owner replaces" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "avatars: owner deletes" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- Realtime (RLS applies to change events).
-- ---------------------------------------------------------------------------
alter publication supabase_realtime add table public.transfers;
