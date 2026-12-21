import * as SecureStore from 'expo-secure-store';

/*
 * Secrets, kept in the iPhone Keychain or encrypted by the Android Keystore.
 * Readable after the phone has been unlocked once since it started, so that an
 * SOS can still be sent while the screen is locked. Never copied to a backup or
 * to another phone.
 */
const options: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
// The phone itself only releases this entry after a fingerprint or face check, and
// destroys it when a fingerprint or face is added, so a newly added one cannot open the app.
const biometricOptions: SecureStore.SecureStoreOptions = {
  keychainService: 'igotu-biometric',
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  requireAuthentication: true,
  authenticationPrompt: 'Unlock IGOT-U',
};

const keys = ['token', 'user', 'pin', 'databaseKey', 'biometricEnabled', 'sos', 'silentSos', 'recordAudio', 'evidence'] as const;
export type VaultKey = (typeof keys)[number];
const BIOMETRIC_KEY = 'biometricUnlock';

export const vault = {
  get: (key: VaultKey) => SecureStore.getItemAsync(key, options),
  set: (key: VaultKey, value: string) => SecureStore.setItemAsync(key, value, options),
  remove: (key: VaultKey) => SecureStore.deleteItemAsync(key, options),
  async clear() {
    for (const key of keys) await SecureStore.deleteItemAsync(key, options);
    await SecureStore.deleteItemAsync(BIOMETRIC_KEY, biometricOptions);
  },
};

export const biometrics = {
  available: () => SecureStore.canUseBiometricAuthentication(),
  enabled: async () => (await vault.get('biometricEnabled')) === 'yes',

  async enable() {
    await SecureStore.setItemAsync(BIOMETRIC_KEY, 'ok', biometricOptions);
    await vault.set('biometricEnabled', 'yes');
  },
  async disable() {
    await vault.remove('biometricEnabled');
    await SecureStore.deleteItemAsync(BIOMETRIC_KEY, biometricOptions);
  },

  /** 'reset' = the fingerprints or faces on this phone changed, so the PIN is needed to turn it on again. */
  async unlock(): Promise<'ok' | 'cancelled' | 'reset'> {
    let value: string | null;
    try {
      value = await SecureStore.getItemAsync(BIOMETRIC_KEY, biometricOptions);
    } catch {
      return 'cancelled';
    }
    if (value === 'ok') return 'ok';
    await biometrics.disable();
    return 'reset';
  },
};
