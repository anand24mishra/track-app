import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TrackProvider } from '../src/ui/TrackProvider.tsx';

export default function Layout() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <TrackProvider>
        <Stack>
          <Stack.Screen name="index" options={{ title: 'Track' }} />
          <Stack.Screen name="txn/[id]" options={{ title: 'Transaction' }} />
          <Stack.Screen name="settings" options={{ title: 'Server' }} />
        </Stack>
      </TrackProvider>
    </SafeAreaProvider>
  );
}
