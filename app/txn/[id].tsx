import { useLocalSearchParams } from 'expo-router';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { detailFields, rawFields, rowAmount, rowNote } from '../../src/domain/describe.ts';
import type { Field } from '../../src/domain/describe.ts';
import { StatusBanner } from '../../src/ui/StatusBanner.tsx';
import { styles } from '../../src/ui/theme.ts';
import { useTrack } from '../../src/ui/TrackProvider.tsx';

function Row({ label, value }: Field) {
  return (
    <View style={styles.field} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={styles.fieldValue} selectable>
        {value}
      </Text>
    </View>
  );
}

export default function Detail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const view = useTrack();
  const insets = useSafeAreaInsets();
  // Read from the live data on every change, so an update shows up here too.
  const txn = view.byId.get(id);

  if (!txn) {
    return (
      <View style={styles.centered}>
        <Text style={styles.emptyTitle}>
          {view.ready ? 'This transaction is no longer in your history' : 'Loading'}
        </Text>
        {view.ready ? <Text style={styles.muted}>Your bank may have removed it.</Text> : null}
      </View>
    );
  }
  const amount = rowAmount(txn);
  const note = rowNote(txn);
  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      <StatusBanner />
      <Text style={[styles.detailAmount, amount.incoming && styles.incoming]}>{amount.main}</Text>
      <Text style={[styles.muted, styles.padded]}>{[amount.original, note].filter(Boolean).join(' · ')}</Text>
      {detailFields(txn, view.accounts).map((f) => (
        <Row key={f.label} {...f} />
      ))}
      <Text style={styles.section}>AS RECEIVED FROM THE BANK</Text>
      {rawFields(txn.raw).map((f) => (
        <Row key={f.label} {...f} />
      ))}
    </ScrollView>
  );
}
