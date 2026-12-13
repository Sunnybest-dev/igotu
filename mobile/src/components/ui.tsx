import { ReactNode, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput,
  TextInputProps, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing } from './theme';

export function Screen({ children, onRefresh, refreshing = false, header = false }: {
  children: ReactNode; onRefresh?: () => void; refreshing?: boolean;
  /** True when a navigation header already fills the top of the screen. */
  header?: boolean;
}) {
  return (
    <SafeAreaView style={styles.screen} edges={header ? ['bottom', 'left', 'right'] : undefined}>
      <KeyboardAvoidingView style={styles.fill} behavior="padding" keyboardVerticalOffset={header ? 100 : 0}>
        <ScrollView
          contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh && (
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />
          )}>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export const Title = ({ children }: { children: ReactNode }) =>
  <Text style={styles.title} accessibilityRole="header">{children}</Text>;
export const Heading = ({ children }: { children: ReactNode }) =>
  <Text style={styles.heading} accessibilityRole="header">{children}</Text>;
export const Body = ({ children, muted = false }: { children: ReactNode; muted?: boolean }) =>
  <Text style={[styles.body, muted && { color: colors.muted }]}>{children}</Text>;
export const Card = ({ children }: { children: ReactNode }) => <View style={styles.card}>{children}</View>;

export function Message({ children, tone = 'danger' }: { children: ReactNode; tone?: 'danger' | 'warning' | 'success' }) {
  if (!children) return null;
  return (
    <View style={[styles.message, { borderColor: colors[tone] }]} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Text style={[styles.body, { color: colors[tone] }]}>{children}</Text>
    </View>
  );
}

export function Button({ title, onPress, kind = 'primary', busy = false, disabled = false }: {
  title: string; onPress: () => void; kind?: 'primary' | 'secondary' | 'danger' | 'link'; busy?: boolean; disabled?: boolean;
}) {
  const color = { primary: colors.onAccent, secondary: colors.text, danger: colors.danger, link: colors.accent }[kind];
  const off = disabled || busy;
  return (
    <Pressable
      onPress={onPress} disabled={off} accessibilityRole="button" accessibilityLabel={title}
      accessibilityState={{ disabled: off, busy }}
      style={({ pressed }) => [styles.button, styles[kind], (pressed || off) && { opacity: 0.6 }]}>
      {busy ? <ActivityIndicator color={color} /> : <Text style={[styles.buttonText, { color }]}>{title}</Text>}
    </Pressable>
  );
}

export function Field({ label, hint, secret = false, ...input }: TextInputProps & { label: string; hint?: string; secret?: boolean }) {
  const [visible, setVisible] = useState(false);
  return (
    <View style={styles.field}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>{label}</Text>
        {secret && (
          <Pressable onPress={() => setVisible(v => !v)} hitSlop={12} accessibilityRole="button"
            accessibilityLabel={visible ? `Hide ${label}` : `Show ${label}`}>
            <Text style={styles.show}>{visible ? 'Hide' : 'Show'}</Text>
          </Pressable>
        )}
      </View>
      <TextInput
        placeholderTextColor={colors.muted} style={styles.input} accessibilityLabel={label} accessibilityHint={hint}
        {...(secret ? { secureTextEntry: !visible, autoCapitalize: 'none', autoCorrect: false } : {})}
        {...input}
      />
      {hint && <Text style={styles.hint}>{hint}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, padding: spacing.l, gap: spacing.m },
  title: { color: colors.text, fontSize: 30, fontWeight: '700' },
  heading: { color: colors.text, fontSize: 19, fontWeight: '600' },
  body: { color: colors.text, fontSize: 16, lineHeight: 23 },
  card: { backgroundColor: colors.card, borderRadius: 14, padding: spacing.m, gap: spacing.s },
  message: { borderWidth: 1, borderRadius: 10, padding: 12 },
  button: { minHeight: 50, borderRadius: 12, paddingHorizontal: spacing.m, paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  primary: { backgroundColor: colors.accent },
  secondary: { borderWidth: 1, borderColor: colors.border },
  danger: { borderWidth: 1, borderColor: colors.danger },
  link: {},
  field: { gap: 6 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between' },
  label: { color: colors.text, fontSize: 15, fontWeight: '500' },
  show: { color: colors.accent, fontSize: 15 },
  input: {
    minHeight: 50, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 14,
    fontSize: 17, color: colors.text, backgroundColor: colors.card,
  },
  hint: { color: colors.muted, fontSize: 14 },
});
