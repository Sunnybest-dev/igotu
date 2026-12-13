import { router } from 'expo-router';
import { Body, Button, Card, Heading, Message, Screen } from '../components/ui';
import { useContacts } from '../state/contacts';

export default function Contacts() {
  const { contacts, error, refreshing, refresh } = useContacts();
  return (
    <Screen header onRefresh={refresh} refreshing={refreshing}>
      <Body muted>These people get a text message when you start an SOS. Ask them first, so they know what to do.</Body>
      <Message tone="warning">{error && (contacts ? `${error} You are seeing the last saved list.` : error)}</Message>
      {contacts?.length === 0 && <Body>You have not added anyone yet.</Body>}
      {contacts?.map(c => (
        <Card key={c.id}>
          <Heading>{c.name}</Heading>
          <Body muted>{[c.relationship, c.phone].filter(Boolean).join(' \u00b7 ')}</Body>
          <Button kind="secondary" title={`Edit ${c.name}`} onPress={() => router.push({ pathname: '/contact', params: { id: c.id } })} />
        </Card>
      ))}
      <Button title="Add contact" onPress={() => router.push('/contact')} />
    </Screen>
  );
}
