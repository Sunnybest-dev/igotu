import { router } from 'expo-router';
import { useState } from 'react';
import { Button, Field, Message, Screen } from '../components/ui';
import { errorMessage } from '../lib/api';
import { useSession } from '../state/session';

export default function SignIn() {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Screen header>
      <Message>{error}</Message>
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none"
        autoCorrect={false} autoComplete="email" textContentType="username" />
      <Field label="Password" secret value={password} onChangeText={setPassword} autoComplete="current-password" textContentType="password" />
      <Button title="Sign in" onPress={submit} busy={busy} disabled={!email.trim() || !password} />
      <Button kind="secondary" title="New to IGOT-U? Create an account" onPress={() => router.replace('/sign-up')} />
    </Screen>
  );
}
