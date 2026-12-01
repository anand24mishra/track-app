import { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { headerText, rowAmount, rowLabel, rowNote } from '../domain/describe.ts';
import { istDate, monthLabel } from '../domain/time.ts';
import { treatment } from '../domain/totals.ts';
import type { MonthTotals } from '../domain/totals.ts';
import type { Txn } from '../domain/types.ts';
import { styles } from './theme.ts';

export const TxnRow = memo(function TxnRow({ txn, onOpen }: { txn: Txn; onOpen: (id: string) => void }) {
  const amount = rowAmount(txn);
  const note = rowNote(txn);
  const counted = ['spend', 'income'].includes(treatment(txn));
  return (
    <Pressable
      style={styles.row}
      onPress={() => onOpen(txn.id)}
      accessible
      accessibilityRole="button"
      accessibilityLabel={rowLabel(txn)}>
      <View style={styles.rowLeft}>
        <Text style={styles.merchant} numberOfLines={1}>
          {txn.merchant}
        </Text>
        <Text style={styles.muted} numberOfLines={1}>
          {note ? `${istDate(txn.at)} · ${note}` : istDate(txn.at)}
        </Text>
      </View>
      <View style={styles.rowRight}>
        <Text style={[styles.amount, amount.incoming && counted && styles.incoming, !counted && styles.uncounted]}>
          {amount.main}
        </Text>
        {amount.original ? <Text style={styles.muted}>{amount.original}</Text> : null}
      </View>
    </Pressable>
  );
});

export const MonthHeader = memo(function MonthHeader({
  month,
  totals,
  matches,
  complete,
}: {
  month: string;
  totals: MonthTotals | null;
  matches: number;
  complete: boolean;
}) {
  const label = monthLabel(month);
  if (!totals) {
    const text = `${matches} ${matches === 1 ? 'match' : 'matches'}`;
    return (
      <View style={styles.header} accessible accessibilityRole="header" accessibilityLabel={`${label}, ${text}`}>
        <Text style={styles.month}>{label}</Text>
        <Text style={styles.muted}>{text}</Text>
      </View>
    );
  }
  const { spent, earned, notes } = headerText(totals, complete);
  return (
    <View
      style={styles.header}
      accessible
      accessibilityRole="header"
      accessibilityLabel={[label, `spent ${spent}`, `earned ${earned}`, ...notes].join(', ')}>
      <Text style={styles.month}>{label}</Text>
      <View style={styles.totals}>
        <Text style={styles.total}>Spent {spent}</Text>
        <Text style={[styles.total, styles.incoming]}>Earned {earned}</Text>
      </View>
      {notes.map((note) => (
        <Text key={note} style={styles.muted}>
          {note}
        </Text>
      ))}
    </View>
  );
});
