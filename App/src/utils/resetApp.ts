import { clearWallet } from '../services/wallet';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { signOut } from '../services/auth';

/**
 * Reset entire app to test onboarding flow
 * Use this to clear all stored data and test phone verification
 */
export async function resetApp(): Promise<void> {
  try {
    // End the Supabase session (removes the stored refresh token and its key)
    await signOut().catch(() => undefined);

    // Clear wallet
    await clearWallet();
    
    // Clear phone verification
    await AsyncStorage.removeItem('phone_number');
    
    // Clear any other stored data
    await AsyncStorage.clear();
    
    console.log('✅ App reset successful! Restart the app to see onboarding.');
  } catch (error) {
    console.error('Reset error:', error);
  }
}
