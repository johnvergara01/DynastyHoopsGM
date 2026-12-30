import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { hapticSelection } from '../app/haptics';
import type { LeagueMemberInfo } from '../storage/cloudSync';
import { validateLeaguePassword } from '../storage/cloudAccess';
import { RADIUS, SPACE, TYPE, useTheme, type Theme } from '../theme';
import { Text } from './AppText';
import { Button, Icon, SectionLabel } from './ui';

interface LeagueAccessPanelProps {
  leagueId: string;
  isCommissioner: boolean;
  /** True while the league is still waiting on server creation. */
  pendingCreation?: boolean;
  teams?: { id: string; city: string; name: string; abbreviation: string; ownerUserId?: string | null }[];
  onSetPassword?: (password: string | null) => Promise<{ ok: boolean; error?: string }>;
  onListMembers?: () => Promise<{ ok: boolean; members?: LeagueMemberInfo[]; error?: string }>;
  onRemoveMember?: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onUnbanMember?: (userId: string) => Promise<{ ok: boolean; error?: string }>;
  onReleaseLeagueTeam?: (teamId: string) => Promise<{ ok: boolean; error?: string }>;
  onPromoteMember?: (userId: string) => Promise<{ ok: boolean; error?: string }>;
}

/**
 * League access controls in Settings → League & Cloud: optional password
 * (commissioner) and the member list with remove/unban/promote actions.
 * Server-side membership and roles are enforced by the league-admin function;
 * this panel only sends the requests and shows errors.
 */
export function LeagueAccessPanel({
  leagueId,
  isCommissioner,
  pendingCreation = false,
  teams,
  onSetPassword,
  onListMembers,
  onRemoveMember,
  onUnbanMember,
  onReleaseLeagueTeam,
  onPromoteMember,
}: LeagueAccessPanelProps) {
  const { theme } = useTheme();
  const styles = React.useMemo(() => makeStyles(theme), [theme]);
  const [password, setPassword] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [members, setMembers] = useState<LeagueMemberInfo[] | null>(null);

  const loadMembers = useCallback(async () => {
    if (!onListMembers || pendingCreation) return;
    const res = await onListMembers();
    if (res.ok) setMembers(res.members ?? []);
    else setError(res.error ?? 'Could not load league members.');
  }, [onListMembers, pendingCreation]);

  const [prevLeagueId, setPrevLeagueId] = useState(leagueId);
  if (prevLeagueId !== leagueId) {
    setPrevLeagueId(leagueId);
    setMembers(null);
    setError(null);
    setNotice(null);
  }
  useEffect(() => {
    // Async member refresh; state updates happen after the request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadMembers();
  }, [leagueId, loadMembers]);

  const run = async (
    action: () => Promise<{ ok: boolean; error?: string }>,
    success: string
  ) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await action();
      if (res.ok) setNotice(success);
      else setError(res.error ?? 'Request failed.');
      return res.ok;
    } catch {
      setError('Request failed.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const savePassword = () => {
    if (!onSetPassword) return;
    const trimmed = password.trim();
    const validation = validateLeaguePassword(trimmed || null);
    if (validation) {
      setError(validation);
      return;
    }
    hapticSelection();
    void run(
      () => onSetPassword(trimmed || null),
      trimmed ? 'League password saved.' : 'League password cleared.'
    ).then((ok) => {
      // Keep the typed password on failure so the GM can correct it.
      if (ok) setPassword('');
    });
  };

  if (pendingCreation) {
    return (
      <View style={styles.box}>
        <SectionLabel>LEAGUE ACCESS</SectionLabel>
        <Text style={styles.hint}>
          Not synced yet — the league server row is created on the first
          successful sync. Password and member controls are available after that.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.box}>
      <SectionLabel>LEAGUE ACCESS</SectionLabel>
      {isCommissioner && onSetPassword && (
        <View style={styles.passwordBlock}>
          <Text style={styles.label}>League password (optional)</Text>
          <Text style={styles.hint}>
            8–72 characters. Friends enter it after the invite code. Leave empty
            and save to clear it.
          </Text>
          <View style={styles.row}>
            <TextInput
              style={styles.input}
              value={password}
              onChangeText={setPassword}
              placeholder="Set or change password"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
            />
            <Button
              label="SAVE"
              variant="primary"
              onPress={savePassword}
              disabled={busy}
              accessibilityLabel="Save league password"
              style={styles.btn}
              textStyle={styles.btnText}
            />
          </View>
        </View>
      )}
      {members && (
        <View style={styles.memberList}>
          <Text style={styles.label}>Members ({members.filter((m) => !m.removed_at).length})</Text>
          {members.map((member) => {
            const removed = Boolean(member.removed_at);
            return (
              <View key={member.user_id} style={[styles.memberRow, removed && styles.memberRemoved]}>
                <View style={styles.memberInfo}>
                  <Text style={styles.memberName} numberOfLines={1}>
                    {member.team_id ?? member.gm_id ?? 'GM'} • {member.role}
                    {removed ? ' • removed' : ''}
                  </Text>
                  <Text style={styles.memberMeta} numberOfLines={1}>
                    {member.gm_id ?? member.user_id}
                  </Text>
                </View>
                {isCommissioner && !removed && onPromoteMember && member.role !== 'commissioner' && (
                  <TouchableOpacity
                    style={styles.smallBtn}
                    onPress={() => {
                      hapticSelection();
                      void run(
                        () => onPromoteMember(member.user_id),
                        'Commissioner role transferred.'
                      ).then(() => loadMembers());
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Make ${member.gm_id ?? 'member'} commissioner`}
                  >
                    <Icon name="star" size={14} color={theme.goldLight} />
                  </TouchableOpacity>
                )}
                {isCommissioner && !removed && onRemoveMember && (
                  <TouchableOpacity
                    style={styles.smallBtn}
                    onPress={() => {
                      hapticSelection();
                      void run(
                        () => onRemoveMember(member.user_id),
                        'Member removed. Set a new password so they cannot rejoin. If their old team stays under Claimed teams, press FREE to clear its alerts.'
                      ).then(() => loadMembers());
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${member.gm_id ?? 'member'}`}
                  >
                    <Icon name="trash" size={14} color={theme.danger} />
                  </TouchableOpacity>
                )}
                {isCommissioner && removed && onUnbanMember && (
                  <TouchableOpacity
                    style={styles.smallBtn}
                    onPress={() => {
                      hapticSelection();
                      void run(
                        () => onUnbanMember(member.user_id),
                        'Member access restored.'
                      ).then(() => loadMembers());
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Restore ${member.gm_id ?? 'member'}`}
                  >
                    <Icon name="check" size={14} color={theme.accent} />
                  </TouchableOpacity>
                )}
              </View>
            );
          })}
        </View>
      )}
      {isCommissioner && onReleaseLeagueTeam && (teams ?? []).some((team) => team.ownerUserId) && (
        <View style={styles.memberList}>
          <Text style={styles.label}>Claimed teams</Text>
          <Text style={styles.hint}>
            Free a team to clear its owner, alerts and draft watchlist. Use this when a removed legacy member has a team that stays claimed.
          </Text>
          {(teams ?? [])
            .filter((team) => Boolean(team.ownerUserId))
            .map((team) => (
              <View key={team.id} style={styles.memberRow}>
                <View style={styles.memberInfo}>
                  <Text style={styles.memberName} numberOfLines={1}>
                    {team.abbreviation} • {team.city} {team.name}
                  </Text>
                  <Text style={styles.memberMeta} numberOfLines={1}>
                    {team.ownerUserId}
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.freeBtn}
                  disabled={busy}
                  onPress={() => {
                    hapticSelection();
                    void run(
                      () => onReleaseLeagueTeam(team.id),
                      'Team freed. The team is open to claim.'
                    ).then(() => loadMembers());
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Free ${team.city} ${team.name} team`}
                >
                  <Text style={styles.freeBtnText}>FREE</Text>
                </TouchableOpacity>
              </View>
            ))}
        </View>
      )}
      {notice && <Text style={styles.notice}>{notice}</Text>}
      {error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

const makeStyles = (t: Theme) =>
  StyleSheet.create({
    box: {
      marginTop: SPACE.sm,
      padding: SPACE.md,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: t.border,
      backgroundColor: t.inset,
      gap: SPACE.sm,
    },
    label: { color: t.text, ...TYPE.body, fontSize: 13, fontWeight: '800' },
    hint: { color: t.textMuted, fontSize: 12, lineHeight: 16 },
    passwordBlock: { gap: SPACE.xs },
    row: { flexDirection: 'row', gap: SPACE.sm, alignItems: 'center' },
    input: {
      flex: 1,
      minHeight: 40,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: t.border,
      backgroundColor: t.card,
      color: t.text,
      paddingHorizontal: SPACE.sm,
      fontSize: 13,
    },
    btn: { borderRadius: RADIUS.md, minHeight: 40, justifyContent: 'center', paddingHorizontal: 12 },
    btnText: { fontSize: 12, fontWeight: '900' },
    memberList: { gap: SPACE.xs },
    memberRow: { flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, paddingVertical: 4 },
    memberRemoved: { opacity: 0.6 },
    memberInfo: { flex: 1 },
    memberName: { color: t.text, fontSize: 12, fontWeight: '700' },
    memberMeta: { color: t.textMuted, fontSize: 11 },
    smallBtn: {
      width: 32,
      height: 32,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: t.border,
      backgroundColor: t.card,
    },
    freeBtn: {
      height: 32,
      paddingHorizontal: 10,
      borderRadius: 16,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1,
      borderColor: t.border,
      backgroundColor: t.card,
    },
    freeBtnText: { color: t.danger, fontSize: 11, fontWeight: '800' },
    notice: { color: t.accent, fontSize: 12, fontWeight: '700' },
    error: { color: t.danger, fontSize: 12, fontWeight: '700' },
  });
