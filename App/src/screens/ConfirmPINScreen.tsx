import React, { useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Image,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PINInput } from '../components/PINInput';
import { createWallet, getWallet, WalletMismatchError } from '../services/wallet';
import { getMyAccounts, linkWallet } from '../services/db';
import { COLORS, SPACING, TYPOGRAPHY } from '../constants/theme';
import { AlertManager } from '../utils/alert';

const FONT_SIZES = TYPOGRAPHY.sizes;

interface ConfirmPINScreenProps {
  navigation: any;
  route: any;
}

export const ConfirmPINScreen: React.FC<ConfirmPINScreenProps> = ({
  navigation,
  route,
}) => {
  const { pin: originalPin, phoneNumber } = route.params;
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const creating = useRef(false);

  // Link the new wallet to the signed-in profile (SEP-53 proof). If this fails (offline),
  // the app retries before the first payment.
  const linkNewWallet = async (pin: string) => {
    try {
      const wallet = await getWallet(pin);
      if (wallet) await linkWallet(wallet);
    } catch (error) {
      console.warn('Wallet link deferred:', error);
    }
  };

  const handlePINChange = async (newPin: string) => {
    if (creating.current) return;
    setConfirmPin(newPin);
    setError('');
    if (newPin.length !== 6) return;
    if (newPin !== originalPin) {
      setError('PINs do not match');
      setConfirmPin('');
      return;
    }

    creating.current = true;
    setLoading(true);
    try {
      const accounts = await getMyAccounts();
      if (!accounts) {
        setConfirmPin('');
        setError('Could not check your account. Check your connection and enter your PIN again.');
        return;
      }
      if (accounts.length > 0) {
        navigation.replace('RestoreWallet', { mode: 'onboarding' });
        return;
      }
      const walletAddress = await createWallet(originalPin);
      await AsyncStorage.setItem('wallet_address', walletAddress);
      await AsyncStorage.setItem('biometric_enabled', 'false');

      await linkNewWallet(originalPin);

      navigation.reset({ index: 0, routes: [{ name: 'ProfileSetup', params: {
        walletAddress,
        phoneNumber: phoneNumber || '',
      } }] });
    } catch (err) {
      setConfirmPin('');
      AlertManager.alert('Wallet setup', err instanceof WalletMismatchError
        ? 'A wallet already exists on this device. Restart Aaroh to unlock it with your PIN.'
        : 'Failed to create wallet. Please try again.');
    } finally {
      creating.current = false;
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <View style={styles.content}>
        <View style={styles.header}>
          <Image
            source={require('../../assets/splash-icon.png')}
            style={styles.logo}
            resizeMode="contain"
          />
          <Text style={styles.title}>Confirm Your PIN</Text>
          <Text style={styles.subtitle}>
            Re-enter your PIN to confirm
          </Text>
        </View>

        <View style={styles.pinSection}>
          <PINInput
            value={confirmPin}
            onChange={handlePINChange}
            error={error}
            autoFocus
          />
        </View>

        {loading && (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={COLORS.primary} />
            <Text style={styles.loadingText}>Creating your wallet...</Text>
          </View>
        )}
      </View>
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  content: {
    flex: 1,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xl * 2,
  },
  header: {
    alignItems: 'center',
    marginBottom: SPACING.xl * 2,
  },
  logo: {
    width: 80,
    height: 80,
    borderRadius: 40,
    marginBottom: SPACING.lg,
  },
  title: {
    fontSize: FONT_SIZES.xxl,
    fontWeight: 'bold',
    color: COLORS.text,
    marginBottom: SPACING.sm,
  },
  subtitle: {
    fontSize: FONT_SIZES.md,
    color: COLORS.textSecondary,
    textAlign: 'center',
  },
  pinSection: {
    marginBottom: SPACING.xl * 2,
  },
  loadingContainer: {
    alignItems: 'center',
    marginTop: SPACING.xl,
  },
  loadingText: {
    marginTop: SPACING.md,
    fontSize: FONT_SIZES.md,
    color: COLORS.textSecondary,
  },
});
