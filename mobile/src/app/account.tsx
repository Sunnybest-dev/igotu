import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, StyleSheet, Switch, Text, View } from 'react-native';
import { PinPad } from '../components/PinPad';
import { colors } from '../components/theme';
import { Body, Button, Card, Field, Heading, Message, Screen } from '../components/ui';
import { api, Connection, Device, errorMessage, OfflineError } from '../lib/api';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from 'expo-audio';
import { evidence } from '../lib/evidence';
import { silentSos } from '../lib/sos';
import { biometrics } from '../lib/vault';
import { useSession } from '../state/session';

export default function Account() {
  const { user } = useSession();
  return (
    <Screen header>
      <Card>
        <Heading>{user?.fullName}</Heading>
        <Body muted>{user?.email}</Body>
      </Card>
      <SilentSetting />
      <RecordSetting />
      <DuressPin />
      <EndEverySos />
      <Circles />
      <BiometricSetting />
      <Devices />
      <ChangePassword />
      <SignOut />
    </Screen>
  );
}

function SilentSetting() {
  const [on, setOn] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { silentSos.enabled().then(setOn, () => {}); }, []);
  const change = (value: boolean) => {
    setFailed(false);
    silentSos.set(value).then(() => setOn(value), () => setFailed(true));
  };
  return (
    <Card>
      <View style={styles.row}>
        <Text style={styles.label}>Silent SOS</Text>
        <Switch value={on} onValueChange={change} accessibilityLabel="Silent SOS" trackColor={{ true: colors.accent, false: colors.border }} />
      </View>
      <Body muted>
        {'No countdown, sound or vibration, and the screen stays as it is. Your contacts are asked not to call you. '
          + 'Hold the SOS button again to see or end it. Your phone still shows its own sign that location is in use.'}
      </Body>
      {failed && <Message>This could not be changed. Please try again.</Message>}
    </Card>
  );
}

/** Off until the user turns it on: recording laws differ, and some places need everyone's agreement. */
function RecordSetting() {
  const [on, setOn] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { evidence.autoStart().then(setOn, () => {}); }, []);
  const change = async (value: boolean) => {
    setProblem(null);
    try {
      if (value) {
        let permission = await getRecordingPermissionsAsync();
        if (!permission.granted && permission.canAskAgain) permission = await requestRecordingPermissionsAsync();
        if (!permission.granted) return setProblem('IGOT-U may not use the microphone. Allow it in Settings first.');
      }
      await evidence.setAutoStart(value);
      setOn(value);
    } catch {
      setProblem('This could not be changed. Please try again.');
    }
  };
  return (
    <Card>
      <View style={styles.row}>
        <Text style={styles.label}>Record sound during an SOS</Text>
        <Switch value={on} onValueChange={v => { void change(v); }} accessibilityLabel="Record sound during an SOS"
          trackColor={{ true: colors.accent, false: colors.border }} />
      </View>
      <Body muted>
        {'Starts with every SOS, also a silent one. The SOS screen shows that it is recording, and your phone shows that the microphone is on. '
          + 'Each 10 seconds is uploaded at once and kept for 30 days. You can also start recording with one tap during an SOS.'}
      </Body>
      <Body muted>Recording laws differ between countries, and some places require everyone in a conversation to agree. Check the rules where you are.</Body>
      <Message>{problem}</Message>
      <Button kind="link" title="Your recordings" onPress={() => router.push('/recordings')} />
    </Card>
  );
}

function DuressPin() {
  return (
    <Card>
      <Heading>Duress PIN</Heading>
      <Body muted>
        A second PIN for when someone forces you to end an SOS. The SOS seems to end, but it goes on, and your contacts are told that you
        may be under threat.
      </Body>
      <Button kind="secondary" title="Set, change or remove" onPress={() => router.push('/duress-pin')} />
    </Card>
  );
}

/** After the duress PIN this phone shows no SOS, so ending it for real needs its own place. */
function EndEverySos() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const onPin = useCallback(async (pin: string) => {
    setBusy(true);
    setResult(null);
    try {
      await api.endEverySos(pin);
      setOpen(false);
      setResult({ ok: true, text: 'Done. No SOS is running.' });
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  }, []);
  return (
    <Card>
      <Heading>End every SOS</Heading>
      <Body muted>Makes sure that no SOS is still running, also from another phone. Your contacts are told that you ended it.</Body>
      {result && <Message tone={result.ok ? 'success' : 'danger'}>{result.text}</Message>}
      {open ? <PinPad onComplete={onPin} disabled={busy} />
        : <Button kind="secondary" title="Enter PIN" onPress={() => { setResult(null); setOpen(true); }} />}
    </Card>
  );
}

function BiometricSetting() {
  const [on, setOn] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const available = biometrics.available();
  useEffect(() => { biometrics.enabled().then(setOn, () => {}); }, []);

  const change = async (value: boolean) => {
    setMessage(null);
    try {
      await (value ? biometrics.enable() : biometrics.disable());
      setOn(value);
    } catch {
      setMessage('This could not be changed. Please try again.');
    }
  };
  return (
    <Card>
      <View style={styles.row}>
        <Text style={styles.label}>Unlock with fingerprint or face</Text>
        <Switch value={on} onValueChange={change} disabled={!available && !on} accessibilityLabel="Unlock with fingerprint or face"
          trackColor={{ true: colors.accent, false: colors.border }} />
      </View>
      <Body muted>
        {available ? 'Only opens the app. Ending an SOS always needs your PIN. Turns itself off if a fingerprint or face is added to this phone.'
          : 'Not available. Add a fingerprint or face in your phone\u2019s settings first.'}
      </Body>
      <Message>{message}</Message>
    </Card>
  );
}

/** People linked in the app: they get this user's alerts as pushes, or this user gets theirs. */
function Circles() {
  const [people, setPeople] = useState<Connection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.connections().then(c => { setPeople(c); setError(null); }, err => setError(errorMessage(err)));
  }, []);
  useEffect(load, [load]);

  const remove = (c: Connection) => Alert.alert(`Remove ${c.connectedUserName}?`,
    'App alerts stop between you both. Text messages to emergency contacts are not affected.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => { api.removeConnection(c.connectionId).then(load, err => setError(errorMessage(err))); } },
    ]);
  if (people?.length === 0 && !error) return null;
  return (
    <Card>
      <Heading>Linked in the app</Heading>
      <Body muted>You and these people can get each other&apos;s SOS alerts in the app.</Body>
      <Message>{error}</Message>
      {people?.map(c => (
        <View key={c.connectionId} style={styles.device}>
          <Body>{c.connectedUserName}</Body>
          <Button kind="danger" title={`Remove ${c.connectedUserName}`} onPress={() => remove(c)} />
        </View>
      ))}
    </Card>
  );
}

function Devices() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.devices().then(d => { setDevices(d); setError(null); }, err => setError(errorMessage(err)));
  }, []);
  useEffect(load, [load]);

  const signOut = (d: Device) => Alert.alert(`Sign out ${d.deviceName ?? 'this device'}?`, 'IGOT-U will stop working there until someone signs in again.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: () => { api.signOutDevice(d.id).then(load, err => setError(errorMessage(err))); } },
  ]);
  return (
    <Card>
      <Heading>Signed-in devices</Heading>
      <Message>{error}</Message>
      {devices?.map(d => (
        <View key={d.id} style={styles.device}>
          <Body>{d.deviceName ?? 'Unknown device'}{d.current ? ' (this phone)' : ''}</Body>
          <Body muted>Last used {new Date(d.lastUsedAt).toLocaleString()}</Body>
          {!d.current && <Button kind="danger" title={`Sign out ${d.deviceName ?? 'this device'}`} onPress={() => signOut(d)} />}
        </View>
      ))}
    </Card>
  );
}

function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async () => {
    if (next.length < 8) return setResult({ ok: false, text: 'Use at least 8 characters for the new password.' });
    setBusy(true);
    setResult(null);
    try {
      await api.changePassword(current, next);
      setCurrent('');
      setNext('');
      setOpen(false);
      setResult({ ok: true, text: 'Password changed. Your other devices were signed out.' });
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <Heading>Password</Heading>
      {result && <Message tone={result.ok ? 'success' : 'danger'}>{result.text}</Message>}
      {open ? (
        <>
          <Field label="Current password" secret value={current} onChangeText={setCurrent} autoComplete="current-password" textContentType="password" />
          <Field label="New password" secret value={next} onChangeText={setNext} autoComplete="new-password" textContentType="newPassword" />
          <Button title="Change password" onPress={submit} busy={busy} disabled={!current || !next} />
        </>
      ) : <Button kind="secondary" title="Change password" onPress={() => setOpen(true)} />}
    </Card>
  );
}

function SignOut() {
  const { signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const run = async (localOnly: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await signOut(localOnly);
    } catch (err) {
      setOffline(err instanceof OfflineError);
      setError(errorMessage(err));
      setBusy(false);
    }
  };
  const confirm = () => Alert.alert('Sign out?', 'You cannot send an SOS from this phone until you sign in again.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: () => { void run(false); } },
  ]);
  return (
    <>
      <Message>{error}</Message>
      {offline && <Button kind="link" title="Remove the account from this phone anyway" onPress={() => run(true)} />}
      <Button kind="danger" title="Sign out" onPress={confirm} busy={busy} />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  label: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '600' },
  device: { gap: 4, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border },
});
