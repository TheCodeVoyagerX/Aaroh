import { useCallback, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import * as ScreenCapture from 'expo-screen-capture';

let screenCaptureQueue = Promise.resolve();

function queueScreenCapture(operation: () => Promise<void>) {
  const result = screenCaptureQueue.then(operation);
  screenCaptureQueue = result.catch(() => undefined);
  return result;
}

/** Only allow recovery input or display after native capture protection is active. */
export function useRecoveryPrivacy(routeKey: string, clearSecrets: () => void) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const active = useRef(false);

  useFocusEffect(useCallback(() => {
    let focused = true;
    let protectedScreen = false;
    active.current = false;
    setStatus('loading');

    const protect = async () => {
      if (!focused) return;
      if (!(await ScreenCapture.isAvailableAsync())) throw new Error('Capture protection unavailable');
      await ScreenCapture.preventScreenCaptureAsync(routeKey);
      if (Platform.OS === 'ios') await ScreenCapture.enableAppSwitcherProtectionAsync();
      protectedScreen = true;
      if (focused && AppState.currentState === 'active') {
        active.current = true;
        setStatus('ready');
      }
    };
    void queueScreenCapture(protect).catch(() => {
      if (focused) setStatus('unavailable');
    });

    const subscription = AppState.addEventListener('change', (state) => {
      active.current = state === 'active' && protectedScreen;
      if (state !== 'active') clearSecrets();
      if (protectedScreen) setStatus(active.current ? 'ready' : 'loading');
    });

    return () => {
      focused = false;
      active.current = false;
      clearSecrets();
      subscription.remove();
      void queueScreenCapture(async () => {
        await ScreenCapture.allowScreenCaptureAsync(routeKey);
        if (Platform.OS === 'ios' && protectedScreen) {
          await ScreenCapture.disableAppSwitcherProtectionAsync();
        }
      }).catch(() => undefined);
    };
  }, [routeKey, clearSecrets]));

  return { status, active };
}
