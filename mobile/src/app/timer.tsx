import * as Crypto from 'expo-crypto';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { PinPad } from '../components/PinPad';
import { spacing } from '../components/theme';
import { Body, Button, Card, Field, Heading, Message, Screen, Title } from '../components/ui';
import { api, errorMessage, SafetyTimer } from '../lib/api';
import { location } from '../lib/location';
import { reminders } from '../lib/reminders';
import { useContacts } from '../state/contacts';

const CHOICES = [{ label: '30 minutes', minutes: 30 }, { label: '1 hour', minutes: 60 }, { label: '2 hours', minutes: 120 }, { label: '3 hours', minutes: 180 }];
const ADD_MINUTES = 30;
const fromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Where the phone was last, if IGOT-U may know it. Never asks: the timer must start quickly. */
async function place() {
  const p = await location.recent().catch(() => null);
  return p ? { latitude: p.latitude, longitude: p.longitude } : undefined;
}

export default function TimerScreen() {
  const [timer, setTimer] = useState<SafetyTimer | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const { contacts } = useContacts();

  const load = useCallback(async () => {
    try {
      const [active] = await api.timers();
      setTimer(active ?? null);
      setError(null);
      // Reminders for a timer that is over would only cause alarm.
      if (!active) await reminders.clear().catch(() => {});
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  return (
    <Screen header onRefresh={load}>
      <Message>{error}</Message>
      {contacts?.length === 0 && <Message tone="warning">Add an emergency contact first. Otherwise nobody can be alerted.</Message>}
      {timer === undefined ? null : timer ? <Running timer={timer} onChange={setTimer} /> : <Start onStarted={setTimer} />}
    </Screen>
  );
}

function Start({ onStarted }: { onStarted: (t: SafetyTimer) => void }) {
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async (minutes: number) => {
    setBusy(true);
    setError(null);
    try {
      const dueAt = fromNow(minutes);
      const timer = await api.startTimer({
        id: Crypto.randomUUID(), dueAt: dueAt.toISOString(), label: label.trim() || null, position: await place(),
      });
      // The timer runs on the server either way; reminders only help to check in on time.
      if (await reminders.allowed().catch(() => false)) await reminders.schedule(new Date(timer.dueAt)).catch(() => {});
      onStarted(timer);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  return (
    <>
      <Body>
        Choose when you expect to be safe. Your phone reminds you 10 minutes before. If you have not checked in 5 minutes after the time,
        your contacts are told and see your last known place.
      </Body>
      <Field label="Where are you going? (optional)" hint="Only you see this." value={label} onChangeText={setLabel} maxLength={60} />
      <Message>{error}</Message>
      <View style={styles.choices}>
        {CHOICES.map(c => <Button key={c.minutes} kind="secondary" title={`Check in within ${c.label}`} onPress={() => start(c.minutes)} disabled={busy} />)}
      </View>
      <Body muted>This needs an internet connection to start. After that it works even if your phone is lost or switched off.</Body>
    </>
  );
}

function Running({ timer, onChange }: { timer: SafetyTimer; onChange: (t: SafetyTimer | null) => void }) {
  const [asking, setAsking] = useState<'finish' | 'extend' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onPin = useCallback(async (pin: string) => {
    setBusy(true);
    setError(null);
    try {
      if (asking === 'finish') {
        await api.finishTimer(timer.id, pin);
        await reminders.clear().catch(() => {});
        onChange(null);
      } else {
        const from = Math.max(Date.now(), new Date(timer.dueAt).getTime());
        const updated = await api.extendTimer(timer.id, new Date(from + ADD_MINUTES * 60_000).toISOString(), pin, await place());
        await reminders.schedule(new Date(updated.dueAt)).catch(() => {});
        setAsking(null);
        onChange(updated);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }, [asking, timer, onChange]);

  if (asking) {
    return (
      <>
        <Heading>{asking === 'finish' ? 'Check in' : `Add ${ADD_MINUTES} minutes`}</Heading>
        <Body muted>Enter your safety PIN.</Body>
        <Message>{error}</Message>
        <PinPad onComplete={onPin} disabled={busy} />
        <Button kind="link" title="Back" onPress={() => { setError(null); setAsking(null); }} disabled={busy} />
      </>
    );
  }
  return (
    <>
      <Card>
        <Title>Check in by {time(timer.dueAt)}</Title>
        {timer.label && <Body muted>{timer.label}</Body>}
        <Body>If you have not checked in, your contacts are alerted at {time(timer.alertAt)}.</Body>
      </Card>
      <Button title="I am safe" onPress={() => setAsking('finish')} />
      <Button kind="secondary" title={`Add ${ADD_MINUTES} minutes`} onPress={() => setAsking('extend')} />
    </>
  );
}

const styles = StyleSheet.create({ choices: { gap: spacing.s } });
