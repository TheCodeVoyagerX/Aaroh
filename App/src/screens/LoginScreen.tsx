import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Image,
  ActivityIndicator,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { PINInput } from '../components/PINInput';
import { getStoredAddress, verifyPin } from '../services/wallet';
import { WalletPinLockedError } from '../services/pinAttempts';
import { authenticateForUnlock, isBiometricAvailable, getBiometricType } from '../utils/biometric';
import { COLORS, SPACING, TYPOGRAPHY } from '../constants/theme';
import { AlertManager } from '../utils/alert';

const FONT_SIZES = TYPOGRAPHY.sizes;

interface LoginScreenProps {
  navigation: any;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ navigation }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showBiometric, setShowBiometric] = useState(false);
  const [biometricType, setBiometricType] = useState('Biometric');
  const checkingPin = useRef(false);

  useEffect(() => {
    checkAndTriggerBiometric();
  }, []);

  const checkAndTriggerBiometric = async () => {
    const biometricEnabled = await AsyncStorage.getItem('biometric_enabled');
    const available = await isBiometricAvailable();
    
    if (biometricEnabled === 'true' && available) {
      setShowBiometric(true);
      const type = await getBiometricType();
      setBiometricType(type);
      // Auto-trigger biometric on screen load
      setTimeout(() => handleBiometricAuth(), 500);
    }
  };

  const handleBiometricAuth = async () => {
    try {
      const available = await isBiometricAvailable();

      if (!available) {
        AlertManager.alert('Biometric Not Available', 'Please use your PIN to login');
        return;
      }

      const success = await authenticateForUnlock();

      if (success && await syncWalletAddress()) {
        navigation.replace('MainTabs');
      }
    } catch (error) {
      console.error('Biometric auth error:', error);
    }
  };

  const syncWalletAddress = async () => {
    const address = await getStoredAddress();
    if (!address) {
      AlertManager.alert('Wallet PIN Required', 'Sign in with your wallet PIN to finish setting up Stellar.');
      return false;
    }
    await AsyncStorage.setItem('wallet_address', address);
    return true;
  };

  const handlePINChange = (newPin: string) => {
    if (checkingPin.current) return;
    setPin(newPin);
    setError('');

    // Only verify when PIN is complete (6 digits)
    if (newPin.length === 6) {
      void verifyPinAndLogin(newPin);
    }
  };

  const verifyPinAndLogin = async (pinToVerify: string) => {
    checkingPin.current = true;
    setLoading(true);
    
    try {
      const isValid = await verifyPin(pinToVerify);
      
      if (isValid && await syncWalletAddress()) {
        navigation.replace('MainTabs');
      } else {
        setError('Incorrect PIN');
        setPin('');
      }
    } catch (err) {
      setError(err instanceof WalletPinLockedError ? err.message : 'Failed to verify PIN');
      setPin('');
    } finally {
      checkingPin.current = false;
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
          <Text style={styles.title}>Welcome Back</Text>
          <Text style={styles.subtitle}>Enter your PIN to continue</Text>
        </View>

        <View style={styles.pinSection}>
          <PINInput
            value={pin}
            onChange={handlePINChange}
            error={error}
            autoFocus={!showBiometric}
          />
          {loading && (
            <View style={styles.loadingContainer}>
              <ActivityIndicator size="small" color={COLORS.primary} />
              <Text style={styles.loadingText}>Verifying...</Text>
            </View>
          )}
        </View>

        {showBiometric && (
          <TouchableOpacity
            style={styles.biometricButton}
            onPress={handleBiometricAuth}
          >
            <Text style={styles.biometricIcon}>
              {biometricType.includes('Face') ? '😊' : '👆'}
            </Text>
            <Text style={styles.biometricText}>Use Biometric Authentication</Text>
          </TouchableOpacity>
        )}

        <TouchableOpacity
          style={styles.forgotPinButton}
          onPress={() => navigation.navigate('ForgotPIN')}
        >
          <Text style={styles.forgotPinText}>Forgot PIN?</Text>
        </TouchableOpacity>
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
    paddingTop: SPACING.xl * 3,
  },
  header: {
    alignItems: 'center',
    marginBottom: SPACING.xl * 2,
  },
  logo: {
    width: 100,
    height: 100,
    borderRadius: 50,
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
  },
  pinSection: {
    marginBottom: SPACING.xl,
  },
  loadingContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACING.md,
  },
  loadingText: {
    fontSize: FONT_SIZES.sm,
    color: COLORS.textSecondary,
    marginLeft: SPACING.sm,
  },
  biometricButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: SPACING.md,
  },
  biometricIcon: {
    fontSize: 24,
    marginRight: SPACING.sm,
  },
  biometricText: {
    fontSize: FONT_SIZES.md,
    color: COLORS.primary,
    fontWeight: '600',
  },
  forgotPinButton: {
    alignItems: 'center',
    paddingVertical: SPACING.md,
    marginTop: SPACING.md,
  },
  forgotPinText: {
    fontSize: FONT_SIZES.md,
    color: COLORS.primary,
    fontWeight: '500',
  },
});
