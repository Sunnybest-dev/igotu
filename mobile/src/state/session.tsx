import Constants from 'expo-constants';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { api, ApiError, AuthResult, setApiToken, setOnSessionEnded, User } from '../lib/api';
import { deleteDatabase } from '../lib/database';
import { clearLeftoversFromOldInstall } from '../lib/firstRun';
import { hasPin, savePin } from '../lib/pin';
import { sos } from '../lib/sos';
import { vault } from '../lib/vault';

/**
 * loading   reading secure storage
 * error     secure storage could not be read
 * signedOut no account on this phone
 * needsPin  signed in, but this phone has no PIN yet
 * ready     signed in and protected by a PIN
 */
type Status = 'loading' | 'error' | 'signedOut' | 'needsPin' | 'ready';

interface Session {
  status: Status;
  user: User | null;
  /** Why the user was signed out, when they did not do it themselves. */
  notice: string | null;
  /** True right after signing in, when the password does not have to be asked again to set a PIN. */
  passwordKnown: boolean;
  retry: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (fullName: string, email: string, password: string) => Promise<void>;
  /** `localOnly` also works offline, but leaves the session open on the server. */
  signOut: (localOnly?: boolean) => Promise<void>;
  /** Choose a new PIN, for the account and this phone. */
  createPin: (pin: string, password?: string) => Promise<void>;
  /** Use the PIN the account already has on this phone too. */
  adoptPin: (pin: string) => Promise<void>;
}

const Context = createContext<Session | null>(null);
const deviceName = (Constants.deviceName ?? (Platform.OS === 'ios' ? 'iPhone' : 'Android phone')).slice(0, 80);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [user, setUser] = useState<User | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [passwordKnown, setPasswordKnown] = useState(false);
  const password = useRef<string | null>(null);

  const rememberPassword = useCallback((value: string | null) => {
    password.current = value;
    setPasswordKnown(value !== null);
  }, []);

  /** Remove everything about the account from this phone. */
  const wipe = useCallback(async (reason: string | null) => {
    sos.reset();
    setApiToken(null);
    rememberPassword(null);
    setUser(null);
    setNotice(reason);
    setStatus('signedOut');
    await vault.clear();
    await deleteDatabase();
  }, [rememberPassword]);

  const storeUser = useCallback(async (u: User) => {
    setUser(u);
    await vault.set('user', JSON.stringify(u));
  }, []);

  const load = useCallback(async () => {
    setStatus('loading');
    try {
      await clearLeftoversFromOldInstall();
      const [token, storedUser] = [await vault.get('token'), await vault.get('user')];
      if (!token || !storedUser) return setStatus('signedOut');
      setApiToken(token);
      setUser(JSON.parse(storedUser));
      setStatus((await hasPin()) ? 'ready' : 'needsPin');
      // In the background: the app must open without internet.
      api.me().then(storeUser).catch(() => {});
    } catch {
      setStatus('error');
    }
  }, [storeUser]);

  useEffect(() => {
    setOnSessionEnded(() => { void wipe('You were signed out of this phone. Please sign in again.'); });
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    return () => setOnSessionEnded(() => {});
  }, [load, wipe]);

  const begin = useCallback(async (result: AuthResult, usedPassword: string) => {
    await vault.clear();
    await deleteDatabase(); // nothing from a previous account may remain
    await vault.set('token', result.token);
    setApiToken(result.token);
    await storeUser(result.user);
    rememberPassword(usedPassword);
    setNotice(null);
    setStatus('needsPin');
  }, [rememberPassword, storeUser]);

  const finishPin = useCallback(async (pin: string) => {
    await savePin(pin);
    rememberPassword(null);
    if (user) await storeUser({ ...user, hasSafetyPin: true });
    setStatus('ready');
  }, [rememberPassword, storeUser, user]);

  const value = useMemo<Session>(() => ({
    status, user, notice, passwordKnown,
    retry: () => { void load(); },
    signIn: async (email, pw) => begin(await api.login({ email, password: pw, deviceName }), pw),
    signUp: async (fullName, email, pw) => begin(await api.register({ email, password: pw, fullName, deviceName }), pw),
    signOut: async localOnly => {
      if (!localOnly) {
        await api.logout().catch(err => {
          if (!(err instanceof ApiError && err.status === 401)) throw err; // 401: already ended
        });
      }
      await wipe(null);
    },
    createPin: async (pin, typed) => {
      const pw = typed ?? password.current;
      if (!pw) throw new Error('Password needed');
      await api.setSafetyPin(pw, pin);
      await finishPin(pin);
    },
    adoptPin: async pin => {
      await api.verifySafetyPin(pin);
      await finishPin(pin);
    },
  }), [status, user, notice, passwordKnown, load, begin, wipe, finishPin]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSession() {
  const value = useContext(Context);
  if (!value) throw new Error('useSession needs SessionProvider');
  return value;
}
