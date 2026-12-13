import { router } from 'expo-router';
import { Image, StyleSheet, View } from 'react-native';
import { Body, Button, Message, Screen, Title } from '../components/ui';
import { useSession } from '../state/session';

export default function Welcome() {
  const { notice } = useSession();
  return (
    <Screen>
      <View style={styles.top}>
        <Image source={require('../../assets/splash-icon.png')} style={styles.logo} accessibilityIgnoresInvertColors alt="" />
        <Title>Your safety, always on.</Title>
        <Body muted>IGOT-U helps you reach the people you trust when you need them most.</Body>
      </View>
      <Message tone="warning">{notice}</Message>
      <Button title="Create account" onPress={() => router.push('/sign-up')} />
      <Button kind="secondary" title="Sign in" onPress={() => router.push('/sign-in')} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  top: { flex: 1, justifyContent: 'center', gap: 12 },
  logo: { width: 120, height: 120, marginBottom: 12 },
});
