import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert } from 'react-native';
import { PinPad } from '../components/PinPad';
import { Body, Button, Field, Heading, Message, Screen } from '../components/ui';
import { api, ApiError, errorMessage } from '../lib/api';
import { pinProblem } from '../lib/pin';

/**
 * Never says whether a duress PIN is already set, and keeps nothing about it on the
 * phone: someone who forces the user to open this screen must learn nothing from it.
 */
export default function DuressPin() {
  const [step, setStep] = useState<'password' | 'choose' | 'repeat'>('password');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = useCallback(async (value: string | null) => {
    setBusy(true);
    setError(null);
    try {
      await api.setDuressPin(password, value);
      Alert.alert('Saved', value ? 'Try it in a practice, so that you know it well.' : 'The duress PIN no longer works.');
      router.back();
    } catch (err) {
      setError(errorMessage(err));
      setStep(err instanceof ApiError && err.status === 403 ? 'password' : s => (s === 'repeat' ? 'choose' : s));
      setBusy(false);
    }
  }, [password]);

  const onPin = useCallback((entered: string) => {
    setError(null);
    if (step === 'choose') {
      const problem = pinProblem(entered);
      if (problem) return setError(problem);
      setPin(entered);
      return setStep('repeat');
    }
    if (entered !== pin) {
      setStep('choose');
      return setError('The PINs were not the same. Choose a PIN again.');
    }
    void save(entered);
  }, [step, pin, save]);

  return (
    <Screen header>
      <Message>{error}</Message>
      {step === 'password' ? (
        <>
          <Body>
            If someone forces you to end an SOS, enter this PIN instead of your safety PIN. The screen looks as if the SOS has ended. Your
            contacts are told that you may be under threat and must not call you.
          </Body>
          <Body muted>
            Your place is still sent while IGOT-U stays open. To end the SOS for real later, use your safety PIN under Account and security,
            End every SOS.
          </Body>
          <Field label="Password" secret value={password} onChangeText={setPassword} autoComplete="current-password" textContentType="password" />
          <Button title="Choose a duress PIN" disabled={!password || busy} onPress={() => { setError(null); setStep('choose'); }} />
          <Button kind="danger" title="Remove the duress PIN" disabled={!password} busy={busy} onPress={() => save(null)} />
        </>
      ) : (
        <>
          <Heading>{step === 'choose' ? 'Choose 6 digits' : 'Enter the same 6 digits again'}</Heading>
          <Body muted>It must be different from your safety PIN.</Body>
          <PinPad key={step} onComplete={onPin} disabled={busy} />
        </>
      )}
    </Screen>
  );
}
