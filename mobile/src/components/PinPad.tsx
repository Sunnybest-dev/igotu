import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { PIN_LENGTH } from '../lib/pin';
import { colors, spacing } from './theme';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'delete'];

/** Own keypad: the phone's keyboard, which may be a third-party app, never sees the PIN. */
export function PinPad({ onComplete, disabled = false }: { onComplete: (pin: string) => void; disabled?: boolean }) {
  const [pin, setPin] = useState('');

  useEffect(() => {
    if (pin.length < PIN_LENGTH) return;
    // Not in press(): fast taps would each see an old value of `pin` there.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPin('');
    onComplete(pin);
  }, [pin, onComplete]);

  const press = (key: string) =>
    setPin(p => (key === 'delete' ? p.slice(0, -1) : p.length < PIN_LENGTH ? p + key : p));

  return (
    <View style={[styles.pad, disabled && { opacity: 0.4 }]}>
      <View style={styles.dots} accessible accessibilityLabel={`${pin.length} of ${PIN_LENGTH} digits entered`}>
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <View key={i} style={[styles.dot, i < pin.length && { backgroundColor: colors.accent }]} />
        ))}
      </View>
      <View style={styles.keys}>
        {KEYS.map((key, i) => key === '' ? <View key={i} style={styles.key} /> : (
          <Pressable
            key={i} disabled={disabled} onPress={() => press(key)} accessibilityRole="button"
            accessibilityLabel={key === 'delete' ? 'Delete' : key}
            style={({ pressed }) => [styles.key, key !== 'delete' && styles.digit, pressed && { opacity: 0.5 }]}>
            <Text style={styles.keyText}>{key === 'delete' ? '⌫' : key}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { alignItems: 'center', gap: spacing.l },
  dots: { flexDirection: 'row', gap: 14 },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: colors.accent },
  keys: { flexDirection: 'row', flexWrap: 'wrap', width: 264, gap: 12 },
  key: { width: 80, height: 68, alignItems: 'center', justifyContent: 'center' },
  digit: { borderRadius: 34, backgroundColor: colors.card },
  keyText: { color: colors.text, fontSize: 26 },
});
