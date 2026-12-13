/** A stand-in for the phone's secure storage. Entries that need a fingerprint follow `biometric`. */
export const store = new Map<string, string>();
export const biometric = { result: 'ok' as 'ok' | 'cancelled' | 'changed' };

type Options = { requireAuthentication?: boolean; keychainService?: string } | undefined;
const name = (key: string, o: Options) => `${o?.keychainService ?? 'default'}/${key}`;

export const secureStoreMock = {
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 2,
  canUseBiometricAuthentication: () => true,
  getItemAsync: async (key: string, o: Options) => {
    if (o?.requireAuthentication) {
      if (biometric.result === 'cancelled') throw new Error('User canceled');
      if (biometric.result === 'changed') return null;
    }
    return store.get(name(key, o)) ?? null;
  },
  setItemAsync: async (key: string, value: string, o: Options) => { store.set(name(key, o), value); },
  deleteItemAsync: async (key: string, o: Options) => { store.delete(name(key, o)); },
};
