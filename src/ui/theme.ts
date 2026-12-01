import { StyleSheet } from 'react-native';

export const colors = {
  background: '#ffffff',
  text: '#14171a',
  muted: '#5b646d',
  line: '#e4e7ea',
  band: '#f3f5f7',
  accent: '#0b6bcb',
  incoming: '#0a6b34',
  warn: '#8a4b00',
  warnBackground: '#fff3dc',
};

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 8, backgroundColor: colors.background },
  emptyTitle: { fontSize: 17, fontWeight: '600', color: colors.text, textAlign: 'center' },
  muted: { fontSize: 13, color: colors.muted },
  link: { color: colors.accent, fontSize: 15, fontWeight: '600', padding: 12 },

  banner: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 8, backgroundColor: colors.band },
  bannerWarn: { backgroundColor: colors.warnBackground },
  bannerText: { flex: 1 },
  bannerTitle: { fontSize: 13, fontWeight: '600', color: colors.text },
  bannerTitleWarn: { color: colors.warn },

  searchRow: { flexDirection: 'row', alignItems: 'center', margin: 12, borderWidth: 1, borderColor: colors.line, borderRadius: 10 },
  search: { flex: 1, paddingHorizontal: 12, paddingVertical: 8, fontSize: 16, color: colors.text },

  header: { backgroundColor: colors.band, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.line },
  month: { fontSize: 15, fontWeight: '700', color: colors.text },
  totals: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, marginTop: 2 },
  total: { fontSize: 13, color: colors.text },

  row: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line, backgroundColor: colors.background },
  rowLeft: { flex: 1, paddingRight: 12 },
  rowRight: { alignItems: 'flex-end' },
  merchant: { fontSize: 15, color: colors.text },
  amount: { fontSize: 15, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] },
  incoming: { color: colors.incoming },
  uncounted: { color: colors.muted, fontWeight: '400' },

  detailAmount: { fontSize: 30, fontWeight: '700', color: colors.text, paddingHorizontal: 16, paddingTop: 20 },
  section: { fontSize: 13, fontWeight: '700', color: colors.muted, paddingHorizontal: 16, paddingTop: 24, paddingBottom: 4 },
  field: { paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  fieldValue: { fontSize: 15, color: colors.text, marginTop: 2 },

  input: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 12, fontSize: 16, color: colors.text, margin: 16, marginBottom: 4 },
  button: { backgroundColor: colors.accent, borderRadius: 10, padding: 14, margin: 16, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  padded: { paddingHorizontal: 16 },
});
