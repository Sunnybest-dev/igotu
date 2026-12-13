import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { PinPad } from '../components/PinPad';
import { Body, Button, Field, Message, Screen, Title } from '../components/ui';
import { ApiError, errorMessage } from '../lib/api';
import { pinProblem } from '../lib/pin';
import { useSession } from '../state/session';

type Step = 'existing' | 'password' | 'choose' | 'repeat';

/**
 * Sets the PIN on this phone. `reset` is the "forgot PIN" route: it always asks for
 * the password, because the person holding the phone may not be its owner.
 */
export function PinSetup({ reset = false, onDone, onCancel }: { reset?: boolean; onDone?: () => void; onCancel?: () => void }) {
  const { user, passwordKnown, createPin, adoptPin } = useSession();
  const firstChoice: Step = passwordKnown && !reset ? 'choose' : 'password';
  const [step, setStep] = useState<Step>(!reset && user?.hasSafetyPin ? 'existing' : firstChoice);
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onPin = useCallback(async (entered: string) => {
    setError(null);
    if (step === 'choose') {
      const problem = pinProblem(entered);
      if (problem) return setError(problem);
      setPin(entered);
      return setStep('repeat');
    }
    if (step === 'repeat' && entered !== pin) {
      setStep('choose');
      return setError('The PINs were not the same. Choose a PIN again.');
    }
    setBusy(true);
    try {
      if (step === 'existing') await adoptPin(entered);
      else await createPin(entered, password || undefined);
      onDone?.();
    } catch (err) {
      setError(errorMessage(err));
      if (step === 'repeat') {
        const wrongPassword = err instanceof ApiError && err.status === 403;
        setStep(wrongPassword ? 'password' : 'choose');
        if (wrongPassword) setPassword('');
      }
    } finally {
      setBusy(false);
    }
  }, [step, pin, password, adoptPin, createPin, onDone]);

  const text = {
    existing: ['Enter your safety PIN', 'You already have a PIN for this account. Enter it to use it on this phone too.'],
    password: ['Confirm your password', 'Your password is needed to choose a new PIN.'],
    choose: ['Choose a safety PIN', 'This PIN opens IGOT-U and is needed to end an SOS, so nobody else can call off your alert. Do not use your phone\u2019s PIN.'],
    repeat: ['Repeat your PIN', 'Enter the same 6 digits again.'],
  }[step];

  return (
    <Screen>
      <Title>{text[0]}</Title>
      <Body muted>{text[1]}</Body>
      <Message>{error}</Message>
      {step === 'password' ? (
        <>
          <Field label="Password" secret value={password} onChangeText={setPassword} autoComplete="current-password" textContentType="password" />
          <Button title="Continue" disabled={!password} onPress={() => { setError(null); setStep('choose'); }} />
        </>
      ) : (
        <View>
          {/* key: start with empty digits at every step */}
          <PinPad key={step} onComplete={onPin} disabled={busy} />
        </View>
      )}
      {step === 'existing' && (
        <Button kind="link" title="I forgot my PIN" onPress={() => { setError(null); setStep(firstChoice); }} />
      )}
      {onCancel && <Button kind="link" title="Cancel" onPress={onCancel} disabled={busy} />}
    </Screen>
  );
}
