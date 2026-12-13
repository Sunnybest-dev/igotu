import { useCallback, useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { silentSos, sos } from '../lib/sos';
import { colors, spacing } from './theme';

export const HOLD_MS = 2000;

/** Starts while it is being held, not on release, so it also works if the phone is knocked away. */
export function SosButton({ size = 200 }: { size?: number }) {
  const [silent, setSilent] = useState(false);
  const [tooShort, setTooShort] = useState(false);
  const progress = useState(() => new Animated.Value(0))[0];
  useEffect(() => { silentSos.enabled().then(setSilent, () => {}); }, []);

  const start = useCallback(() => {
    progress.setValue(0);
    setTooShort(false);
    // Read again: the setting may have changed while this button was on the screen.
    silentSos.enabled().catch(() => silent).then(now => sos.begin({ silent: now }));
  }, [progress, silent]);

  const fill = (toValue: number, duration: number) => Animated.timing(progress, { toValue, duration, useNativeDriver: true }).start();
  return (
    <View style={styles.box}>
      <Pressable
        onPressIn={() => { setTooShort(false); if (!silent) fill(1, HOLD_MS); }} onPressOut={() => { if (!silent) fill(0, 150); }}
        onPress={() => setTooShort(true)} onLongPress={start} delayLongPress={HOLD_MS} pressRetentionOffset={60}
        accessibilityRole="button" accessibilityLabel="SOS" accessibilityHint="Alerts your emergency contacts"
        // With a screen reader, a double tap is deliberate enough.
        accessibilityActions={[{ name: 'activate', label: 'Start SOS' }]}
        onAccessibilityAction={e => { if (e.nativeEvent.actionName === 'activate') start(); }}
        style={[styles.button, { width: size, height: size, borderRadius: size / 2 }]}>
        <Animated.View pointerEvents="none" style={[styles.fill, { borderRadius: size / 2, opacity: progress, transform: [{ scale: progress }] }]} />
        <Text style={[styles.text, { fontSize: size / 4 }]}>SOS</Text>
      </Pressable>
      <Text style={styles.hint} accessibilityLiveRegion="polite">{tooShort ? 'Keep holding for 2 seconds' : 'Hold for 2 seconds'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', gap: spacing.s },
  button: { backgroundColor: colors.sos, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  fill: { ...StyleSheet.absoluteFill, backgroundColor: '#8E1616' },
  text: { color: colors.text, fontWeight: '800', letterSpacing: 2 },
  hint: { color: colors.muted, fontSize: 16 },
});
