import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking } from 'react-native';
import { Body, Button, Card, Field, Heading, Message, Screen } from '../components/ui';
import { api, errorMessage } from '../lib/api';
import { push, PushState } from '../lib/push';

type Step = { at: 'code' } | { at: 'confirm'; from: string } | { at: 'done'; from: string; alerts: PushState };

/** Accept an invitation to be someone's emergency contact. Opened from igotu://join?code=… or by typing the code. */
export default function Join() {
  const params = useLocalSearchParams<{ code?: string }>();
  const [code, setCode] = useState(params.code ?? '');
  const [step, setStep] = useState<Step>({ at: 'code' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await action(); } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  };
  const check = () => run(async () => {
    const invitation = await api.previewInvitation(code.trim());
    setStep({ at: 'confirm', from: invitation.fromUserName });
  });
  const accept = (from: string) => run(async () => {
    await api.acceptInvitation(code.trim());
    const alerts = await push.register(true).catch((): PushState => 'unavailable');
    setStep({ at: 'done', from, alerts });
  });

  if (step.at === 'done') {
    return (
      <Screen header>
        <Heading>You are in {step.from}&apos;s Safety Circle</Heading>
        {step.alerts === 'on' ? (
          <Body>If {step.from} needs help, you get an alert on this phone and a text message. Tap the alert to see where they are.</Body>
        ) : (
          <>
            <Message tone="warning">
              {step.alerts === 'denied'
                ? 'IGOT-U may not show notifications, so you will only get text messages. Allow notifications to get alerts in the app too.'
                : 'This phone cannot get app alerts yet, so you will only get text messages.'}
            </Message>
            {step.alerts === 'denied' && <Button kind="secondary" title="Open settings" onPress={() => { void Linking.openSettings(); }} />}
          </>
        )}
        <Button title="Done" onPress={() => router.replace('/')} />
      </Screen>
    );
  }
  return (
    <Screen header>
      <Message>{error}</Message>
      {step.at === 'confirm' ? (
        <Card>
          <Heading>{step.from} wants you as an emergency contact</Heading>
          <Body>If {step.from} starts an SOS, you are alerted and see where they are. Only accept if you know this person and are willing to help.</Body>
          <Button title={`Accept ${step.from}`} onPress={() => accept(step.from)} busy={busy} />
          <Button kind="secondary" title="No thanks" onPress={() => router.back()} disabled={busy} />
        </Card>
      ) : (
        <>
          <Body>Someone asked you to be their emergency contact? Enter the code from their message.</Body>
          <Field label="Invitation code" value={code} onChangeText={setCode} autoCapitalize="none" autoCorrect={false} />
          <Button title="Continue" onPress={check} busy={busy} disabled={code.trim().length < 20} />
        </>
      )}
    </Screen>
  );
}
