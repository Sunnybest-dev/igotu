import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { Button, Field, Message, Screen } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { loadContacts } from '../lib/database';

/** Adds a contact, or edits the one in ?id= */
export default function ContactForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [relationship, setRelationship] = useState('');
  const [loaded, setLoaded] = useState(!id);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!id) return;
    void (async () => {
      const find = (list: Awaited<ReturnType<typeof loadContacts>>) => list.find(c => c.id === id);
      try {
        const c = find(await loadContacts().catch(() => [])) ?? find(await api.contacts());
        if (!c) return setError('This contact no longer exists.');
        setName(c.name);
        setPhone(c.phone ?? '');
        setRelationship(c.relationship ?? '');
        setLoaded(true);
      } catch (err) {
        setError(errorMessage(err));
      }
    })();
  }, [id]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      router.back();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  const save = () => {
    const contact = { name: name.trim(), phone: phone.trim(), relationship: relationship.trim() || null };
    return run(() => (id ? api.updateContact(id, contact) : api.addContact(contact)));
  };
  const remove = () => Alert.alert(`Remove ${name}?`, 'They will no longer be alerted when you start an SOS.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => { void run(() => api.deleteContact(id!)); } },
  ]);

  return (
    <Screen header>
      <Stack.Screen options={{ title: id ? 'Edit contact' : 'Add contact' }} />
      <Message>{error}</Message>
      <Field label="Name" value={name} onChangeText={setName} maxLength={60} editable={loaded} />
      <Field label="Phone number" hint="Start with + and the country code, for example +44 7700 900123." value={phone}
        onChangeText={setPhone} keyboardType="phone-pad" editable={loaded} />
      <Field label="Relationship (optional)" value={relationship} onChangeText={setRelationship} maxLength={40} editable={loaded} />
      <Button title="Save" onPress={save} busy={busy} disabled={!loaded || !name.trim() || !phone.trim()} />
      {id && loaded && <Button kind="danger" title="Remove contact" onPress={remove} disabled={busy} />}
    </Screen>
  );
}
