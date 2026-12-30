import { StyleSheet } from 'react-native';
import { type Theme } from '../../theme';

export const makeCompareStyles = (t: Theme) => StyleSheet.create({
  cmpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: t.border,
  },
  cmpHeader: { borderBottomWidth: 2, borderBottomColor: t.textFaint },
  cmpTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  cmpCount: { color: t.textMuted, fontSize: 12, fontWeight: '700' },
  cmpClearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: t.border,
    backgroundColor: t.inset,
  },
  cmpClearText: { color: t.textBody, fontSize: 12, fontWeight: '800' },
  cmpLabelCell: { width: 52 },
  cmpNameCell: { width: 130, paddingHorizontal: 6 },
  cmpName: { color: t.text, fontSize: 13, fontWeight: '800' },
  cmpMeta: { color: t.textMuted, fontSize: 11, marginBottom: 4 },
  cmpBarRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  cmpBarLabel: { color: t.textMuted, fontSize: 10, fontWeight: '700', width: 24 },
  cmpBarVal: { fontSize: 11, fontWeight: '800', width: 20, textAlign: 'right' },
  cmpBar: { flex: 1, minWidth: 24 },
  cmpLabel: { color: t.textMuted, fontSize: 12, fontWeight: '700', width: 52 },
  cmpVal: {
    color: t.textBody,
    fontSize: 13,
    fontWeight: '700',
    width: 130,
    textAlign: 'center',
  },
  cmpWin: { color: t.success },
});
