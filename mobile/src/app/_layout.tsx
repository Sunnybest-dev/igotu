import * as Notifications from 'expo-notifications';
import { Stack } from 'expo-router';
import * as ScreenCapture from 'expo-screen-capture';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { colors } from '../components/theme';
import { Body, Button, Screen, Title } from '../components/ui';
import { openAlert, push } from '../lib/push';
import { AppLock } from '../state/appLock';
import { SessionProvider, useSession } from '../state/session';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // Blocks screenshots and screen recording, and hides the app in Android's recent apps.
  ScreenCapture.usePreventScreenCapture();
  useEffect(() => {
    if (Platform.OS === 'ios') ScreenCapture.enableAppSwitcherProtectionAsync(1).catch(() => {});
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <SessionProvider>
        <Navigation />
      </SessionProvider>
    </SafeAreaProvider>
  );
}

function Navigation() {
  const { status } = useSession();
  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync();
  }, [status]);

  return <><Alerts ready={status === 'ready'} /><Screens /></>;
}

/** Keeps this phone registered for alerts, and opens the one the user tapped. */
function Alerts({ ready }: { ready: boolean }) {
  const tapped = Notifications.useLastNotificationResponse();
  useEffect(() => { if (ready) openAlert(tapped); }, [ready, tapped]);
  // Tokens can change. Never asks here: only after accepting an invitation.
  useEffect(() => { if (ready) push.register(false).catch(() => {}); }, [ready]);
  return null;
}

function Screens() {
  const { status, retry } = useSession();
  if (status === 'loading') return null; // the splash screen is still showing
  if (status === 'error') {
    return (
      <Screen>
        <Title>IGOT-U could not start</Title>
        <Body>Your phone&apos;s secure storage could not be read. Unlock your phone and try again.</Body>
        <Button title="Try again" onPress={retry} />
      </Screen>
    );
  }
  return (
    <AppLock>
      <Stack screenOptions={{
        headerStyle: { backgroundColor: colors.background }, headerTintColor: colors.text, headerShadowVisible: false,
        contentStyle: { backgroundColor: colors.background },
      }}>
        <Stack.Protected guard={status === 'signedOut'}>
          <Stack.Screen name="welcome" options={{ headerShown: false }} />
          <Stack.Screen name="sign-in" options={{ title: 'Sign in' }} />
          <Stack.Screen name="sign-up" options={{ title: 'Create account' }} />
        </Stack.Protected>
        <Stack.Protected guard={status === 'needsPin'}>
          <Stack.Screen name="pin-setup" options={{ headerShown: false }} />
        </Stack.Protected>
        <Stack.Protected guard={status === 'ready'}>
          <Stack.Screen name="index" options={{ headerShown: false }} />
          <Stack.Screen name="contacts" options={{ title: 'Emergency contacts' }} />
          <Stack.Screen name="contact" options={{ title: 'Contact' }} />
          <Stack.Screen name="recordings" options={{ title: 'Recordings' }} />
          <Stack.Screen name="join" options={{ title: 'Invitation' }} />
          <Stack.Screen name="timer" options={{ title: 'Safety timer' }} />
          <Stack.Screen name="duress-pin" options={{ title: 'Duress PIN' }} />
          <Stack.Screen name="account" options={{ title: 'Account and security' }} />
        </Stack.Protected>
      </Stack>
    </AppLock>
  );
}
