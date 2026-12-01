import * as Network from 'expo-network';
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { AppState, Platform, Pressable, Text, View } from 'react-native';
import { openExpoDb } from '../db/expoDb.ts';
import { createController } from '../state/controller.ts';
import type { Controller } from '../state/controller.ts';
import { colors, styles } from './theme.ts';

/** How often an open app asks for changes. Also what resumes a failed download. */
const POLL_MS = 60_000;

const DEFAULT_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE ??
  (Platform.OS === 'android' ? 'http://10.0.2.2:4010' : 'http://localhost:4010');

let opening: Promise<Controller> | null = null;

/** One database and one controller for the life of the process. */
function open(): Promise<Controller> {
  opening ??= openExpoDb().then(async (db) => {
    const controller = createController({
      db,
      defaultBaseUrl: DEFAULT_BASE_URL,
      log: (message) => console.log(`[track] ${message}`),
    });
    void controller.start().catch((e) => console.log(`[track] start failed: ${e?.message ?? e}`));
    return controller;
  });
  opening.catch(() => {
    opening = null;
  });
  return opening;
}

const Context = createContext<Controller | null>(null);

export function TrackProvider({ children }: { children: ReactNode }) {
  const [controller, setController] = useState<Controller | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailure(null);
    open().then(setController, (e) => setFailure(String(e?.message ?? e)));
  }, []);
  useEffect(load, [load]);

  useEffect(() => {
    if (!controller) return;
    const network = (state: Network.NetworkState) => void controller.setOnline(state.isConnected !== false);
    void Network.getNetworkStateAsync().then(network);
    const networkSubscription = Network.addNetworkStateListener(network);
    let previous = AppState.currentState;
    const appSubscription = AppState.addEventListener('change', (next) => {
      if (next === 'active' && previous !== 'active') void controller.sync('resume');
      previous = next;
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void controller.sync('timer');
    }, POLL_MS);
    return () => {
      networkSubscription.remove();
      appSubscription.remove();
      clearInterval(timer);
    };
  }, [controller]);

  if (failure) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyTitle}>Could not open the saved data</Text>
        <Text style={styles.muted}>{failure}</Text>
        <Pressable accessibilityRole="button" onPress={load}>
          <Text style={{ color: colors.accent, padding: 12 }}>Try again</Text>
        </Pressable>
      </View>
    );
  }
  if (!controller) return <View style={styles.centered} />;
  return <Context.Provider value={controller}>{children}</Context.Provider>;
}

export function useController(): Controller {
  const controller = useContext(Context);
  if (!controller) throw new Error('useController outside TrackProvider');
  return controller;
}

export function useTrack() {
  const controller = useController();
  return useSyncExternalStore(controller.subscribe, controller.getView);
}
