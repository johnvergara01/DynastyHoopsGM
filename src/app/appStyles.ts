import { StyleSheet } from 'react-native';
import type { Theme } from '../theme';

export const makeStyles = (t: Theme) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: t.bgDeep,
  },
  loadingScreen: {
    flex: 1,
    backgroundColor: t.bgDeep,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  loadingCard: {
    width: '100%',
    maxWidth: 320,
    alignItems: 'center',
    gap: 12,
    backgroundColor: t.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: t.border,
    padding: 20,
  },
  loadingBadge: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.inset,
    borderWidth: 1,
    borderColor: t.goldLight,
  },
  loadingTitle: {
    color: t.brand,
    fontSize: 28,
    lineHeight: 32,
    letterSpacing: 1.5,
    textAlign: 'center',
  },
  loadingSkeleton: {
    width: '100%',
    marginTop: 4,
  },
  loadingText: {
    color: t.textMuted,
    fontSize: 14,
    fontWeight: '700',
  },
  body: {
    flex: 1,
  },
  tabReveal: {
    flex: 1,
  },
});
