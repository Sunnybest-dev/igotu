import { useCallback, useEffect, useState } from 'react';
import { PinPad } from '../components/PinPad';
import { SosButton } from '../components/SosButton';
import { Body, Button, Message, Screen, Title } from '../components/ui';
import { checkPin, pinWaitSeconds } from '../lib/pin';
import { biometrics } from '../lib/vault';
import { PinSetup } from './PinSetup';

const waitText = (s: number) => (s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} seconds`);

export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const [forgot, setForgot] = useState(false);
  const [wait, setWait] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [biometric, setBiometric] = useState(false);

  const tryBiometric = useCallback(async () => {
    const result = await biometrics.unlock().catch(() => 'cancelled' as const);
    if (result === 'ok') return onUnlock();
    if (result === 'reset') {
      setBiometric(false);
      setError('The fingerprints or faces on this phone have changed. Use your PIN, then turn this on again under Account.');
    }
  }, [onUnlock]);

  useEffect(() => {
    pinWaitSeconds().then(setWait, () => {});
    biometrics.enabled().then(on => {
      setBiometric(on);
      if (on) void tryBiometric();
    }, () => {});
    // Only once, when the lock screen appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(w => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const onPin = useCallback(async (pin: string) => {
    try {
      const result = await checkPin(pin);
      if (result.ok) return onUnlock();
      setWait(result.waitSeconds);
      setError('That PIN is not correct.');
    } catch {
      setError('The PIN could not be checked. Please try again.');
    }
  }, [onUnlock]);

  if (forgot) return <PinSetup reset onDone={onUnlock} onCancel={() => setForgot(false)} />;

  return (
    <Screen>
      <Title>IGOT-U is locked</Title>
      <Body muted>Enter your safety PIN.</Body>
      <Message>{wait > 0 ? `Too many wrong tries. Try again in ${waitText(wait)}.` : error}</Message>
      <PinPad onComplete={onPin} disabled={wait > 0} />
      {biometric && <Button kind="secondary" title="Use fingerprint or face" onPress={tryBiometric} />}
      <Button kind="link" title="Forgot PIN?" onPress={() => setForgot(true)} />
      <SosButton size={120} />
    </Screen>
  );
}
