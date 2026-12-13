import { useState } from 'react';
import { Button, Field, Message, Screen } from '../components/ui';
import { errorMessage } from '../lib/api';
import { useSession } from '../state/session';

export default function SignUp() {
  const { signUp } = useSession();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (password.length < 8) return setError('Use at least 8 characters for your password.');
    setBusy(true);
    setError(null);
    try {
      await signUp(fullName, email, password);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <Screen header>
      <Message>{error}</Message>
      <Field label="Full name" hint="Your emergency contacts see this name in an alert." value={fullName}
        onChangeText={setFullName} autoComplete="name" textContentType="name" maxLength={60} />
      <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none"
        autoCorrect={false} autoComplete="email" textContentType="username" />
      <Field label="Password" hint="At least 8 characters. It cannot be reset by email yet, so keep it somewhere safe." secret
        value={password} onChangeText={setPassword} autoComplete="new-password" textContentType="newPassword" />
      <Button title="Create account" onPress={submit} busy={busy} disabled={!fullName.trim() || !email.trim() || !password} />
    </Screen>
  );
}
