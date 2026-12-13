import { createContext, ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { colors } from '../components/theme';
import { sos, useSos } from '../lib/sos';
import { LockScreen } from '../screens/LockScreen';
import { SosScreen } from '../screens/SosScreen';
import { useSession } from './session';

/** Long enough to copy something from another app, short enough if the phone is put down. */
export const LOCK_AFTER_MS = 30_000;

const Context = createContext<{ lock: () => void } | null>(null);

/**
 * Shows the lock screen instead of the app: when the app starts, and after it has
 * been in the background for a while. The app's screens are removed while locked,
 * so a link or the back button cannot get around the lock.
 *
 * An SOS comes before the lock: starting one never needs the PIN, and its screen shows
 * nothing of the account. Ending it does need the PIN, and leaves the lock as it was.
 */
export function AppLock({ children }: { children: ReactNode }) {
  const { status } = useSession();
  const { visible: sosVisible } = useSos();
  // Entering or choosing the PIN during sign-in counts as unlocking.
  const [locked, setLocked] = useState(true);
  const [covered, setCovered] = useState(false);
  const leftAt = useRef<number | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (status === 'needsPin' || status === 'signedOut') setLocked(false);
    if (status === 'ready') void sos.restore();
  }, [status]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      setCovered(state !== 'active'); // hides the content in the list of recent apps
      if (state === 'background') leftAt.current ??= Date.now();
      if (state === 'active' && leftAt.current !== null) {
        const away = Date.now() - leftAt.current;
        leftAt.current = null;
        if (away >= LOCK_AFTER_MS || away < 0) setLocked(true); // negative: the clock was changed
      }
    });
    return () => subscription.remove();
  }, []);

  const value = useMemo(() => ({ lock: () => setLocked(true) }), []);
  return (
    <Context.Provider value={value}>
      {status === 'ready' && sosVisible ? <SosScreen />
        : status === 'ready' && locked ? <LockScreen onUnlock={() => setLocked(false)} /> : children}
      {covered && <View style={styles.cover} />}
    </Context.Provider>
  );
}

export function useAppLock() {
  const value = useContext(Context);
  if (!value) throw new Error('useAppLock needs AppLock');
  return value;
}

const styles = StyleSheet.create({
  cover: { ...StyleSheet.absoluteFill, backgroundColor: colors.background },
});
