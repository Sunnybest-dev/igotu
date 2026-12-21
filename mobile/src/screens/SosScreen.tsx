import * as SMS from 'expo-sms';
import { useCallback, useEffect, useState } from 'react';
import { BackHandler, Linking, StyleSheet, Text, View } from 'react-native';
import { PinPad } from '../components/PinPad';
import { colors, spacing } from '../components/theme';
import { Body, Button, Card, Heading, Message, Screen, Title } from '../components/ui';
import { Contact, Delivery, errorMessage, Position, SosAnswer } from '../lib/api';
import { loadContacts } from '../lib/database';
import { emergencyNumber } from '../lib/emergencyNumbers';
import { evidence, useEvidence } from '../lib/evidence';
import { location } from '../lib/location';
import { sos as engine, SosState, useSos } from '../lib/sos';

export function SosScreen() {
  const state = useSos();
  // The back button must not close the app in the middle of an SOS.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, []);
  return state.phase === 'countdown' ? <Countdown seconds={state.secondsLeft} /> : <Active state={state} />;
}

function Countdown({ seconds }: { seconds: number }) {
  return (
    <Screen>
      <View style={styles.countdown}>
        <Title>Alerting your contacts in</Title>
        <Text style={styles.number} accessibilityLiveRegion="assertive">{seconds}</Text>
      </View>
      <Button kind="secondary" title="Cancel" onPress={engine.cancelCountdown} />
    </Screen>
  );
}

const ANSWERS: Record<SosAnswer['answer'], string> = {
  COMING: 'Is on it', CANNOT: 'Cannot help', CALLED_SERVICES: 'Called emergency services', RECEIVED: 'Got the test',
};
const TEXT: Record<Delivery['status'], string> = {
  QUEUED: 'Sending\u2026', SENT: 'Text sent', DELIVERED: 'Text delivered', FAILED: 'Text not sent',
};
const APP: Record<Delivery['status'], string> = {
  QUEUED: 'App alert sending\u2026', SENT: 'App alert sent', DELIVERED: 'App alert sent', FAILED: 'App alert not sent',
};
type Person = { id: string; name: string; text: string; tone: string; failed: boolean };

/** One line for each person: their answer, or else how far the latest text and app alert got. */
function people(view: SosState['view']): Person[] {
  // By id: two contacts can have the same name.
  const byId = new Map<string, { name: string; sms?: Delivery; push?: Delivery }>();
  for (const d of view?.deliveries ?? []) {
    if ((d.channel !== 'sms' && d.channel !== 'push') || d.kind === 'ALL_CLEAR') continue;
    const id = d.contactId ?? d.id;
    const person = byId.get(id) ?? { name: d.contactName ?? 'Contact' };
    const channel = d.channel as 'sms' | 'push';
    // A repeat that failed does not undo one that arrived.
    if (!(d.status === 'FAILED' && person[channel])) person[channel] = d;
    byId.set(id, person);
  }
  const list = new Map<string, Person>([...byId].map(([id, p]) => {
    const sent = [p.sms, p.push].filter((d): d is Delivery => Boolean(d));
    const failed = sent.every(d => d.status === 'FAILED');
    // An app alert that failed only matters when there is no text either.
    const parts = [p.sms && TEXT[p.sms.status], p.push && (p.push.status !== 'FAILED' || !p.sms) && APP[p.push.status]];
    const tone = failed ? colors.danger : sent.every(d => d.status === 'QUEUED') ? colors.muted : colors.text;
    return [id, { id, name: p.name, text: parts.filter(Boolean).join(' \u00b7 '), tone, failed }];
  }));
  for (const r of view?.responses ?? []) {
    list.set(r.contactId, {
      id: r.contactId, name: r.name, text: ANSWERS[r.answer], tone: r.answer === 'CANNOT' ? colors.warning : colors.success, failed: false,
    });
  }
  return [...list.values()];
}

function Active({ state }: { state: SosState }) {
  const { sos, view, offline, located, position } = state;
  const [ending, setEnding] = useState(false);
  const [stopping, setStopping] = useState(false);
  const list = people(view);
  const reachedNobody = view !== null && list.every(p => p.failed);
  if (!sos) return null;
  if (ending) return <End test={sos.test} onBack={() => setEnding(false)} />;
  if (stopping) return <StopRecording onDone={() => setStopping(false)} />;

  return (
    <Screen>
      {sos.test ? <Title>Practice</Title> : <View style={styles.on}><Title>SOS is on</Title></View>}
      {sos.test && <Body>This is only a test. Your contacts are told that there is no emergency.</Body>}

      {!sos.accepted ? (
        <Message tone="warning">
          {offline ? 'No connection yet. IGOT-U keeps trying. You can also send a text or call.' : 'Alerting your contacts\u2026'}
        </Message>
      ) : reachedNobody ? <Message>No alert could be sent to your contacts. Call someone now.</Message>
        : offline && <Message tone="warning">Connection lost. Your contacts were alerted and see your last known place.</Message>}

      {list.length > 0 && (
        <Card>
          <Heading>Your contacts</Heading>
          {list.map(p => (
            <View key={p.id} style={styles.person} accessible accessibilityLabel={`${p.name}: ${p.text}`}>
              <Text style={styles.name}>{p.name}</Text>
              <Text style={[styles.status, { color: p.tone }]}>{p.text}</Text>
            </View>
          ))}
        </Card>
      )}

      {!sos.test && <Recording sosId={sos.id} onStop={() => setStopping(true)} />}
      {!sos.test && (
        <>
          <CallServices position={position} />
          {(!sos.accepted || reachedNobody) && <TextFromPhone position={position} />}
          <Body muted>{{
            starting: 'Finding where you are\u2026', on: 'Your contacts can see where you are.',
            denied: 'Your contacts cannot see where you are, because IGOT-U may not use your location.',
          }[located]}</Body>
          {located === 'denied' && <Button kind="link" title="Open settings" onPress={() => { void Linking.openSettings(); }} />}
        </>
      )}
      <Button kind="secondary" title={sos.test ? 'End practice' : 'End SOS'} onPress={() => setEnding(true)} />
      {sos.silent && <Button kind="link" title="Hide this screen" onPress={engine.hide} />}
    </Screen>
  );
}

function CallServices({ position }: { position: Position | null }) {
  const [number, setNumber] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const known = position !== null;
  useEffect(() => {
    if (!position || number) return;
    let current = true;
    location.country(position).then(c => { if (current) setNumber(emergencyNumber(c)); }, () => {});
    return () => { current = false; };
    // Once there is a position; looking it up again for every new one is not needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known]);
  return (
    <>
      <Button title={number ? `Call emergency services (${number})` : 'Call emergency services'}
        onPress={() => { Linking.openURL(`tel:${number ?? ''}`).catch(() => setFailed(true)); }} />
      {failed && <Message>Open your phone app and call your local emergency number.</Message>}
    </>
  );
}

/** Without internet: opens the phone's own texting app with everything filled in. The user presses send. */
function TextFromPhone({ position }: { position: Position | null }) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => { loadContacts().then(setContacts, () => {}); }, []);
  const phones = contacts.flatMap(c => (c.phone ? [c.phone] : []));
  const open = async () => {
    const place = position ? ` I am here: https://maps.google.com/?q=${position.latitude},${position.longitude}` : '';
    try {
      await SMS.sendSMSAsync(phones, `EMERGENCY: I need help.${place}`);
    } catch {
      setFailed(true);
    }
  };
  if (phones.length === 0) return null;
  return (
    <>
      <Button kind="secondary" title="Text my contacts from this phone" onPress={open} />
      {failed && <Message>This phone could not open a text message.</Message>}
    </>
  );
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** Always in view while recording: the sign, the time, and how much is safely stored. */
function Recording({ sosId, onStop }: { sosId: string; onStop: () => void }) {
  const rec = useEvidence();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!rec.recording) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [rec.recording]);
  const waiting = rec.recorded - rec.uploaded;
  const stored = rec.recorded === 0 ? null
    : waiting === 0 ? `All ${rec.recorded} pieces stored safely.` : `${rec.uploaded} of ${rec.recorded} pieces stored, ${waiting} waiting to upload.`;
  return (
    <Card>
      {rec.recording ? (
        <>
          <View style={styles.recording} accessible accessibilityLabel={`Recording sound, ${clock((now - (rec.startedAt ?? now)) / 1000)}`}>
            <View style={styles.dot} />
            <Text style={styles.name}>Recording sound {clock(Math.max(0, now - (rec.startedAt ?? now)) / 1000)}</Text>
          </View>
          {stored && <Body muted>{stored}</Body>}
          <Button kind="secondary" title="Stop recording" onPress={onStop} />
        </>
      ) : (
        <>
          <Heading>Sound recording</Heading>
          {rec.problem && <Message tone="warning">{rec.problem}</Message>}
          {stored && <Body muted>{stored}</Body>}
          <Body muted>Records sound as evidence. Your phone shows that the microphone is on.</Body>
          <Button kind="secondary" title="Record sound" onPress={() => { void evidence.start(sosId); }} />
        </>
      )}
    </Card>
  );
}

function StopRecording({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onPin = useCallback(async (pin: string) => {
    setBusy(true);
    const problem = await evidence.stop(pin);
    setBusy(false);
    if (problem) setError(`${problem} Still recording.`);
    else onDone();
  }, [onDone]);
  return (
    <Screen>
      <Title>Stop recording</Title>
      <Body muted>Enter your safety PIN. The SOS stays on.</Body>
      <Message>{error}</Message>
      <PinPad onComplete={onPin} disabled={busy} />
      <Button kind="link" title="Back" onPress={onDone} disabled={busy} />
    </Screen>
  );
}

function End({ test, onBack }: { test: boolean; onBack: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const onPin = useCallback(async (pin: string) => {
    setBusy(true);
    setError(null);
    try {
      await engine.end(pin);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }, []);
  return (
    <Screen>
      <Title>{test ? 'End the practice' : 'End the SOS'}</Title>
      <Body muted>Enter your safety PIN.</Body>
      <Message>{error && `${error}${test ? '' : ' The SOS is still on.'}`}</Message>
      <PinPad onComplete={onPin} disabled={busy} />
      <Button kind="link" title="Back" onPress={onBack} disabled={busy} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  countdown: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.m },
  number: { color: colors.text, fontSize: 120, fontWeight: '800' },
  on: { backgroundColor: colors.sos, borderRadius: 14, padding: spacing.m },
  recording: { flexDirection: 'row', alignItems: 'center', gap: spacing.s },
  dot: { width: 14, height: 14, borderRadius: 7, backgroundColor: colors.sos },
  person: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.m, paddingVertical: 6 },
  name: { color: colors.text, fontSize: 18, flexShrink: 1 },
  status: { fontSize: 16, flexShrink: 1, textAlign: 'right' },
});
