import { router } from 'expo-router';
import { useState } from 'react';
import { Share } from 'react-native';
import { Body, Button, Card, Heading, Message, Screen } from '../components/ui';
import { api, Contact, errorMessage } from '../lib/api';
import { useContacts } from '../state/contacts';

export default function Contacts() {
  const { contacts, error, refreshing, refresh } = useContacts();
  return (
    <Screen header onRefresh={refresh} refreshing={refreshing}>
      <Body muted>
        These people get a text message when you start an SOS. If they also have IGOT-U, invite them to get an alert in the app as well.
        Ask them first, so they know what to do.
      </Body>
      <Message tone="warning">{error && (contacts ? `${error} You are seeing the last saved list.` : error)}</Message>
      {contacts?.length === 0 && <Body>You have not added anyone yet.</Body>}
      {contacts?.map(c => <Person key={c.id} contact={c} />)}
      <Button title="Add contact" onPress={() => router.push('/contact')} />
    </Screen>
  );
}

function Person({ contact: c }: { contact: Contact }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The user sends the invitation themselves, by whatever app they choose.
  const invite = async () => {
    setBusy(true);
    setError(null);
    try {
      const { webLink } = await api.inviteContact(c.id);
      await Share.share({
        message: `${c.name}, I added you as an emergency contact in IGOT-U. If I ever need help you get a text from it. `
          + `Install IGOT-U and open this link to get alerts in the app too (it works for 7 days): ${webLink}`,
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <Heading>{c.name}</Heading>
      <Body muted>{[c.relationship, c.phone].filter(Boolean).join(' · ')}</Body>
      {c.appUserName
        ? <Body>Gets alerts in the app as {c.appUserName}</Body>
        : <Button kind="secondary" title={`Invite ${c.name} to the app`} onPress={invite} busy={busy} />}
      <Message>{error}</Message>
      <Button kind="link" title={`Edit ${c.name}`} onPress={() => router.push({ pathname: '/contact', params: { id: c.id } })} />
    </Card>
  );
}
