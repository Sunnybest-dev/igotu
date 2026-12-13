import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { api, Contact, errorMessage } from '../lib/api';
import { loadContacts, saveContacts } from '../lib/database';

/** Shows the copy on this phone at once, then replaces it with the server's list. */
export function useContacts() {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const fresh = await api.contacts();
      setContacts(fresh);
      setError(null);
      await saveContacts(fresh).catch(() => {}); // the list on screen is still right
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => {
    let current = true;
    void (async () => {
      const saved = await loadContacts().catch(() => []);
      // An empty copy may only mean that nothing was saved yet, so do not show it as "no contacts".
      if (current && saved.length > 0) setContacts(c => c ?? saved);
      if (current) await refresh();
    })();
    return () => { current = false; };
  }, [refresh]));

  return { contacts, error, refreshing, refresh };
}
