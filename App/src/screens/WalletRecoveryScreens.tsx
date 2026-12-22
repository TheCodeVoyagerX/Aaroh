import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { usePreventRemove } from '@react-navigation/native';
import type { StackScreenProps } from '@react-navigation/stack';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Button } from '../components/Button';
import { PINInput } from '../components/PINInput';
import { COLORS, SPACING, TYPOGRAPHY } from '../constants/theme';
import type { RootStackParamList } from '../navigation';
import { getMyAccounts, linkWallet } from '../services/db';
import { WalletPinLockedError } from '../services/pinAttempts';
import { checkPhrase, createBackupQuiz } from '../services/recoveryPhrase';
import type { QuizQuestion } from '../services/recoveryPhrase';
import {
  confirmPhraseBackup, getRecoveryPhrase, getStoredAddress, isPhraseBackedUp,
  restoreWallet, WalletMismatchError,
} from '../services/wallet';
import { useRecoveryPrivacy } from '../utils/useRecoveryPrivacy';

function RecoveryLayout({ title, children }: React.PropsWithChildren<{ title: string }>) {
  return (
    <SafeAreaView style={styles.screen} edges={['left', 'right', 'bottom']}>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function RecoveryError({ message }: { message: string }) {
  return message ? <Text accessibilityRole="alert" style={styles.error}>{message}</Text> : null;
}

function ProtectionStatus({ status }: { status: 'loading' | 'unavailable' }) {
  return (
    <Text style={styles.body}>
      {status === 'unavailable'
        ? 'Screen capture protection is unavailable. Open Aaroh on a supported Android or iOS device.'
        : 'Preparing the protected screen…'}
    </Text>
  );
}

export function BackupWalletScreen({ navigation, route }: StackScreenProps<RootStackParamList, 'BackupWallet'>) {
  const [pin, setPin] = useState('');
  const [phrase, setPhrase] = useState('');
  const [address, setAddress] = useState('');
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const session = useRef(0);

  const clearSecrets = useCallback(() => {
    session.current += 1;
    setPin('');
    setPhrase('');
    setAddress('');
    setQuestions([]);
    setQuestionIndex(0);
    setError('');
  }, []);
  const { status, active } = useRecoveryPrivacy(route.key, clearSecrets);

  useEffect(() => {
    let mounted = true;
    void isPhraseBackedUp().then((saved) => { if (mounted) setConfirmed(saved); }).catch(() => undefined);
    return () => { mounted = false; };
  }, []);

  const leave = () => {
    if (route.params?.duringSetup) navigation.replace('MainTabs');
    else navigation.goBack();
  };

  const reveal = async () => {
    if (!active.current || pending.current || pin.length !== 6) return;
    const attempt = session.current;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const words = await getRecoveryPhrase(pin);
      const walletAddress = words && await getStoredAddress();
      if (!active.current || session.current !== attempt) return;
      if (!words || !walletAddress) {
        setError('Could not unlock the wallet with that PIN.');
        return;
      }
      setAddress(walletAddress);
      setPhrase(words);
    } catch (err) {
      if (session.current === attempt) {
        setError(err instanceof WalletPinLockedError ? err.message : 'Could not open the wallet backup. Try again.');
      }
    } finally {
      pending.current = false;
      setPin('');
      setBusy(false);
    }
  };

  const question = questions[questionIndex];
  const verifyWord = async (word: string) => {
    if (!question || !active.current || pending.current) return;
    if (question.answer !== word) {
      session.current += 1;
      setQuestions([]);
      setQuestionIndex(0);
      setAddress('');
      setError('That word did not match. Unlock the wallet to review the phrase and try again.');
      return;
    }
    setError('');
    if (questionIndex + 1 < questions.length) {
      setQuestionIndex(questionIndex + 1);
      return;
    }

    const attempt = session.current;
    pending.current = true;
    setBusy(true);
    try {
      await confirmPhraseBackup(address);
      if (session.current !== attempt) return;
      clearSecrets();
      setConfirmed(true);
    } catch {
      if (session.current === attempt) setError('Could not save backup confirmation. Try again.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <RecoveryLayout title="Back up your wallet">
      {status !== 'ready' ? <ProtectionStatus status={status} /> : phrase ? (
        <>
          <Text style={styles.body}>Write these words down in order and store them somewhere private. Anyone with these words can use your wallet.</Text>
          <View style={styles.wordList}>
            {phrase.split(' ').map((word, index) => (
              <Text key={index} style={styles.word}>{index + 1}. {word}</Text>
            ))}
          </View>
          <Button title="I wrote it down" onPress={() => {
            try {
              setQuestions(createBackupQuiz(phrase));
              setPhrase('');
            } catch {
              clearSecrets();
              setError('Could not start the backup check. Unlock the wallet to try again.');
            }
          }} />
        </>
      ) : question ? (
        <>
          <Text style={styles.body}>Check {questionIndex + 1} of {questions.length}. Which word is number {question.position}?</Text>
          {question.options.map((word) => (
            <Button key={word} title={word} variant="outline" disabled={busy} onPress={() => void verifyWord(word)} />
          ))}
        </>
      ) : (
        <>
          <Text style={styles.body}>
            {confirmed ? 'Backup confirmed. You can review the recovery phrase with your PIN.'
              : 'A recovery phrase lets you restore this wallet if you lose access to your device. Enter your wallet PIN to see it.'}
          </Text>
          <PINInput value={pin} onChange={(value) => { if (!pending.current) setPin(value); }} />
          <Button title="Show recovery phrase" loading={busy} disabled={pin.length !== 6} onPress={() => void reveal()} />
        </>
      )}
      <RecoveryError message={error} />
      <Button title={confirmed || !route.params?.duringSetup ? 'Done' : 'Back up later'} variant="ghost" disabled={busy} onPress={leave} />
    </RecoveryLayout>
  );
}

class RestoreAccountError extends Error {}

export function RestoreWalletScreen({ navigation, route }: StackScreenProps<RootStackParamList, 'RestoreWallet'>) {
  const fromOnboarding = route.params.mode === 'onboarding';
  const [input, setInput] = useState('');
  const [acceptedPhrase, setAcceptedPhrase] = useState('');
  const [pin, setPin] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const pending = useRef(false);
  const session = useRef(0);

  const clearSecrets = useCallback(() => {
    session.current += 1;
    setInput('');
    setAcceptedPhrase('');
    setPin('');
    setConfirmation('');
    setError('');
  }, []);
  const { status, active } = useRecoveryPrivacy(route.key, clearSecrets);
  usePreventRemove(busy, () => undefined);
  useEffect(() => {
    if (finished) navigation.reset({ index: 0, routes: [{ name: fromOnboarding ? 'MainTabs' : 'Login' }] });
  }, [finished, fromOnboarding, navigation]);

  const validatePhrase = () => {
    const result = checkPhrase(input);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError('');
    setAcceptedPhrase(result.mnemonic);
    setInput('');
  };

  const restore = async () => {
    if (!active.current || pending.current || pin.length !== 6 || confirmation.length !== 6) return;
    if (pin !== confirmation) {
      setError('The PINs do not match.');
      setConfirmation('');
      return;
    }
    if (/^(\d)\1{5}$/.test(pin) || pin === '123456' || pin === '654321') {
      setError('Choose a PIN without an obvious pattern.');
      return;
    }

    pending.current = true;
    const attempt = session.current;
    setBusy(true);
    setError('');
    try {
      const wallet = await restoreWallet(acceptedPhrase, pin, async (candidate) => {
        if (!fromOnboarding) {
          if (!(await getStoredAddress())) throw new WalletMismatchError();
        } else {
          const accounts = await getMyAccounts();
          if (!accounts) throw new RestoreAccountError('Could not verify your Aaroh account. Check your connection and try again.');
          if (accounts.length && !accounts.some((account) => account.public_key === candidate.address)) {
            throw new RestoreAccountError('This phrase does not match a wallet linked to this phone number.');
          }
          if (!accounts.length) {
            const link = await linkWallet(candidate);
            if (!link.ok) throw new RestoreAccountError(link.error === 'already_linked'
              ? 'This wallet is linked to a different Aaroh account. Sign in with that account to restore it.'
              : 'Could not link the wallet to your account. Check your connection and try again.');
          }
        }
        if (!active.current || session.current !== attempt) {
          throw new RestoreAccountError('Wallet restore was interrupted. Enter the phrase to try again.');
        }
      });
      await AsyncStorage.setItem('wallet_address', wallet.address);
      clearSecrets();
      setFinished(true);
    } catch (err) {
      setError(err instanceof WalletMismatchError || err instanceof RestoreAccountError
        ? err.message : 'Could not restore the wallet. Try again.');
    } finally {
      setBusy(false);
      pending.current = false;
    }
  };

  return (
    <RecoveryLayout title={fromOnboarding ? 'Restore your wallet' : 'Reset PIN with your recovery phrase'}>
      {status !== 'ready' ? <ProtectionStatus status={status} /> : busy ? (
        <Text accessibilityLiveRegion="polite" style={styles.body}>Restoring your wallet…</Text>
      ) : acceptedPhrase ? (
        <>
          <Text style={styles.body}>Choose a new 6-digit PIN for this device.</Text>
          <PINInput value={pin} onChange={setPin} />
          <Text style={styles.body}>Confirm your new PIN.</Text>
          <PINInput value={confirmation} onChange={setConfirmation} />
          <Button title="Restore wallet" disabled={pin.length !== 6 || confirmation.length !== 6} onPress={() => void restore()} />
          <Button title="Enter phrase again" variant="ghost" onPress={clearSecrets} />
        </>
      ) : (
        <>
          <Text style={styles.body}>Enter the words in order, separated by spaces.</Text>
          <TextInput
            accessibilityLabel="Recovery phrase"
            style={styles.phraseInput}
            value={input}
            onChangeText={setInput}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="off"
            textContentType="none"
            importantForAutofill="no"
            maxLength={512}
          />
          <Button title="Continue" onPress={validatePhrase} disabled={!input.trim()} />
        </>
      )}
      <RecoveryError message={error} />
    </RecoveryLayout>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: SPACING.lg, gap: SPACING.md },
  title: { color: COLORS.text, fontSize: TYPOGRAPHY.sizes.xxl, fontWeight: '700' },
  body: { color: COLORS.textSecondary, fontSize: TYPOGRAPHY.sizes.base },
  error: { color: COLORS.errorDark, fontSize: TYPOGRAPHY.sizes.md },
  wordList: { backgroundColor: COLORS.surface, borderRadius: 12, padding: SPACING.md, gap: SPACING.sm },
  word: { color: COLORS.text, fontSize: TYPOGRAPHY.sizes.base },
  phraseInput: {
    backgroundColor: COLORS.surface, borderColor: COLORS.border, borderWidth: 1, borderRadius: 12,
    minHeight: 130, padding: SPACING.md, textAlignVertical: 'top', color: COLORS.text,
    fontSize: TYPOGRAPHY.sizes.base,
  },
});
