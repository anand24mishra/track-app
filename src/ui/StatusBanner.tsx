import { Pressable, Text, View } from 'react-native';
import { statusOf } from '../state/status.ts';
import { styles } from './theme.ts';
import { useController, useTrack } from './TrackProvider.tsx';

export function StatusBanner() {
  const view = useTrack();
  const controller = useController();
  const status = statusOf({ ...view, count: view.txns.length });
  const warn = status.tone === 'warn';
  return (
    <View style={[styles.banner, warn && styles.bannerWarn]}>
      <View
        style={styles.bannerText}
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={`Sync status: ${[status.title, status.detail].filter(Boolean).join('. ')}`}>
        <Text style={[styles.bannerTitle, warn && styles.bannerTitleWarn]}>{status.title}</Text>
        {status.detail ? <Text style={styles.muted}>{status.detail}</Text> : null}
        {view.unreadable ? (
          <Text style={styles.muted}>{view.unreadable} records could not be read and are not shown</Text>
        ) : null}
      </View>
      {status.canRetry ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Retry sync" onPress={() => void controller.sync('manual')}>
          <Text style={styles.link}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
