-- Aaroh Supabase schema for an isolated Stellar Testnet demo.
-- The demo policies below are permissive. Use test identities and testnet data only.
-- Run this in Supabase SQL Editor: https://supabase.com/dashboard/project/_/sql

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Users table
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4 (),
    wallet_address TEXT UNIQUE NOT NULL,
    phone_number TEXT UNIQUE, -- User's phone number for login
    pin_hash TEXT,
    biometric_enabled BOOLEAN DEFAULT FALSE,
    profile_photo_url TEXT, -- User profile photo URL
    display_name TEXT, -- User's full name (required during signup)
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Transactions table
CREATE TABLE IF NOT EXISTS transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4 (),
    user_id UUID REFERENCES users (id) ON DELETE CASCADE,
    tx_hash TEXT UNIQUE NOT NULL,
    to_address TEXT NOT NULL,
    from_address TEXT NOT NULL,
    amount DECIMAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN (
            'pending',
            'success',
            'failed'
        )
    ),
    -- Phase 2: Invisible Rail - Two-tier status system
    internal_status TEXT DEFAULT 'processing' CHECK (
        internal_status IN (
            'processing', -- User just submitted, blockchain tx not sent yet
            'submitted', -- Blockchain tx sent, waiting for confirmation
            'confirmed', -- Blockchain confirmed the transaction
            'failed' -- Transaction failed at any stage
        )
    ),
    user_visible_status TEXT DEFAULT 'success' CHECK (
        user_visible_status IN (
            'success', -- Show to user as successful (optimistic UX)
            'failed' -- Show to user as failed
        )
    ),
    failure_reason TEXT, -- User-friendly error message if failed
    submitted_at TIMESTAMP DEFAULT NOW(), -- When user clicked "Pay"
    confirmed_at TIMESTAMP, -- When blockchain confirmed (NULL if not confirmed)
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- Columns used by the mobile profile and receipt flows.
ALTER TABLE users ADD COLUMN IF NOT EXISTS cpay_id TEXT UNIQUE;
ALTER TABLE transactions
    ADD COLUMN IF NOT EXISTS transaction_id TEXT,
    ADD COLUMN IF NOT EXISTS note TEXT,
    ADD COLUMN IF NOT EXISTS sender_name TEXT,
    ADD COLUMN IF NOT EXISTS recipient_name TEXT;

-- Create indexes for better query performance
CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON transactions (user_id);

CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions (status);

CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON transactions (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_wallet_address ON users (wallet_address);

-- Enable Row Level Security (RLS)
ALTER TABLE users ENABLE ROW LEVEL SECURITY;

ALTER TABLE transactions ENABLE ROW LEVEL SECURITY;

-- RLS Policies for users table
DROP POLICY IF EXISTS "Users can view own data" ON users;

CREATE POLICY "Users can view own data" ON users FOR
SELECT USING (true);

DROP POLICY IF EXISTS "Users can insert own data" ON users;

CREATE POLICY "Users can insert own data" ON users FOR
INSERT
WITH
    CHECK (true);

DROP POLICY IF EXISTS "Users can update own data" ON users;

CREATE POLICY "Users can update own data" ON users FOR
UPDATE USING (true);

-- RLS Policies for transactions table
DROP POLICY IF EXISTS "Users can view all transactions" ON transactions;

CREATE POLICY "Users can view all transactions" ON transactions FOR
SELECT USING (true);

DROP POLICY IF EXISTS "Users can insert transactions" ON transactions;

CREATE POLICY "Users can insert transactions" ON transactions FOR
INSERT
WITH
    CHECK (true);

DROP POLICY IF EXISTS "Users can update own transactions" ON transactions;

CREATE POLICY "Users can update own transactions" ON transactions FOR
UPDATE USING (true);

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Triggers for updated_at
DROP TRIGGER IF EXISTS update_users_updated_at ON users;

CREATE TRIGGER update_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_transactions_updated_at ON transactions;

CREATE TRIGGER update_transactions_updated_at BEFORE UPDATE ON transactions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
