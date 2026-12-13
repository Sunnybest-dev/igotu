import { router } from 'expo-router';
import { SosButton } from '../components/SosButton';
import { Body, Button, Card, Heading, Message, Screen, Title } from '../components/ui';
import { sos, useSos } from '../lib/sos';
import { useAppLock } from '../state/appLock';
import { useContacts } from '../state/contacts';
import { useSession } from '../state/session';

export default function Home() {
  const { user } = useSession();
  const { lock } = useAppLock();
  const { contacts, error, refreshing, refresh } = useContacts();
  const { notice } = useSos();

  return (
    <Screen onRefresh={refresh} refreshing={refreshing}>
      <Title>Hello, {user?.fullName.split(' ')[0]}</Title>
      {contacts?.length === 0 && <Message tone="warning">Add an emergency contact. Until then, an SOS reaches nobody.</Message>}
      <SosButton />
      <Body muted>An SOS texts your contacts and shows them where you are. It does not call the police or an ambulance.</Body>
      <Card>
        <Heading>Emergency contacts</Heading>
        <Body muted>
          {contacts === null ? (error ?? 'Loading\u2026')
            : contacts.length === 0 ? 'You have not added anyone yet. Add the people who should be alerted if you need help.'
            : contacts.map(c => c.name).join(', ')}
        </Body>
        <Button kind={contacts?.length === 0 ? 'primary' : 'secondary'} title="Manage contacts" onPress={() => router.push('/contacts')} />
      </Card>
      <Card>
        <Heading>Were you invited?</Heading>
        <Body muted>If someone asked you to be their emergency contact, enter the code from their message.</Body>
        <Button kind="secondary" title="Enter invitation code" onPress={() => router.push('/join')} />
      </Card>
      <Card>
        <Heading>Safety timer</Heading>
        <Body muted>Going somewhere? If you have not checked in by the time you choose, your contacts are alerted.</Body>
        <Button kind="secondary" title="Open safety timer" onPress={() => router.push('/timer')} />
      </Card>
      <Card>
        <Heading>Practise</Heading>
        <Body muted>Sends your contacts a text that is clearly marked as a test. Tell them first.</Body>
        <Message tone="warning">{notice}</Message>
        <Button kind="secondary" title="Start a practice" onPress={() => { sos.clearNotice(); sos.begin({ test: true }); }}
          disabled={!contacts?.length} />
      </Card>
      <Card>
        <Heading>Account and security</Heading>
        <Body muted>Silent SOS, duress PIN, fingerprint or face unlock, signed-in phones and your password.</Body>
        <Button kind="secondary" title="Open" onPress={() => router.push('/account')} />
      </Card>
      <Button kind="link" title="Lock now" onPress={lock} />
    </Screen>
  );
}
