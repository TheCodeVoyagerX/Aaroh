import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { Buffer } from 'buffer';
import { gcm } from '@noble/ciphers/aes.js';
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

if (!isSupabaseConfigured) {
  console.warn('Missing Supabase configuration. Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY.');
}

/**
 * Session storage for supabase-js. A session (access + refresh token) is larger than
 * SecureStore's ~2 KB value limit, so the session is encrypted with AES-256-GCM, the
 * ciphertext goes to AsyncStorage, and a fresh random key per write goes to SecureStore.
 */
const keyName = (name: string) => `aaroh_session_key_${name.replace(/[^\w.-]/g, '_')}`;

const encryptedSessionStorage = {
  async getItem(name: string): Promise<string | null> {
    const [stored, keyB64] = await Promise.all([
      AsyncStorage.getItem(name),
      SecureStore.getItemAsync(keyName(name)),
    ]);
    if (!stored || !keyB64) return null;
    try {
      const bytes = Buffer.from(stored, 'base64');
      const plain = gcm(Buffer.from(keyB64, 'base64'), bytes.subarray(0, 12)).decrypt(bytes.subarray(12));
      return Buffer.from(plain).toString('utf8');
    } catch {
      return null; // Tampered or from another install: treat as signed out.
    }
  },
  async setItem(name: string, value: string): Promise<void> {
    const key = Crypto.getRandomBytes(32);
    const nonce = Crypto.getRandomBytes(12);
    const ct = gcm(key, nonce).encrypt(Buffer.from(value, 'utf8'));
    await SecureStore.setItemAsync(keyName(name), Buffer.from(key).toString('base64'));
    await AsyncStorage.setItem(name, Buffer.concat([Buffer.from(nonce), Buffer.from(ct)]).toString('base64'));
  },
  async removeItem(name: string): Promise<void> {
    await Promise.all([
      AsyncStorage.removeItem(name),
      SecureStore.deleteItemAsync(keyName(name)),
    ]);
  },
};

export const supabase = createClient(
  supabaseUrl || 'http://localhost:54321',
  supabaseAnonKey || 'missing-anon-key',
  {
    auth: {
      storage: encryptedSessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  },
);

// Refresh tokens only while the app is in the foreground (Supabase React Native guidance).
AppState.addEventListener('change', (state) => {
  if (state === 'active') {
    supabase.auth.startAutoRefresh();
  } else {
    supabase.auth.stopAutoRefresh();
  }
});
