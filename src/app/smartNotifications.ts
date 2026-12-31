/**
 * Smart local notifications for single-player leagues: trade offers, injuries,
 * sim results, and the next game reminder (through localNotifications.ts).
 * Everything is best-effort and must never block or break the game.
 */
import { Platform } from 'react-native';
import type { LeagueSnapshot } from '../engine/types';

const CHANNEL_ID = 'smart-alerts';
let handlerReady = false;
let channelReady = false;

function isNative(): boolean {
  return Platform.OS !== 'web';
}

async function ensureNativeSetup(): Promise<void> {
  if (!isNative()) return;
  try {
    const Notifications = await import('expo-notifications');
    if (!handlerReady) {
      Notifications.setNotificationHandler({
        handleNotification: async () => ({
          shouldShowBanner: true,
          shouldShowList: true,
          shouldPlaySound: false,
          shouldSetBadge: false,
        }),
      });
      handlerReady = true;
    }
    if (Platform.OS === 'android' && !channelReady) {
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Smart alerts',
        importance: Notifications.AndroidImportance.DEFAULT,
      });
      channelReady = true;
    }
  } catch {
    // Notifications may be unavailable in preview or web builds.
  }
}

/** Installs the foreground handler and Android channel when smart alerts are on. */
export async function configureSmartNotifications(): Promise<void> {
  await ensureNativeSetup();
}

/** Requests permission for smart alerts; call when the user turns them on. */
export async function requestSmartNotificationPermission(): Promise<boolean> {
  if (!isNative()) return false;
  try {
    await ensureNativeSetup();
    const Notifications = await import('expo-notifications');
    const { status: existing } = await Notifications.getPermissionsAsync();
    if (existing === 'granted') return true;
    const { status } = await Notifications.requestPermissionsAsync();
    return status === 'granted';
  } catch {
    return false;
  }
}

async function present(
  title: string,
  body: string,
  kind: string,
  snapshot: LeagueSnapshot
): Promise<void> {
  if (!isNative()) return;
  try {
    await ensureNativeSetup();
    const Notifications = await import('expo-notifications');
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') return;
    await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        // leagueId + teamId let the app's response handler match the alert
        // to the active save and route the tap.
        data: {
          type: 'smart-alert',
          kind,
          leagueId: snapshot.league.id,
          teamId: snapshot.userTeamId,
        },
        ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
      },
      trigger: null,
    });
  } catch {
    // Best-effort only.
  }
}

function offerIds(snapshot: LeagueSnapshot): Set<string> {
  return new Set(
    [
      ...(snapshot.pendingTradeOffers ?? []),
      ...(snapshot.pendingTradeOffer ? [snapshot.pendingTradeOffer] : []),
    ].map((o) => o.id)
  );
}

/**
 * Compares two snapshots after a local sim/catch-up and sends local alerts
 * for new incoming trade offers, new user-team injuries and sim results.
 * Callers gate this on the user's smartNotifications setting and local mode.
 */
export async function notifySmartEvents(
  before: LeagueSnapshot,
  after: LeagueSnapshot
): Promise<void> {
  if (!isNative()) return;
  const userTeamId = after.userTeamId;

  // New incoming CPU trade offers.
  const beforeOfferIds = offerIds(before);
  const afterOffers = [
    ...(after.pendingTradeOffers ?? []),
    ...(after.pendingTradeOffer ? [after.pendingTradeOffer] : []),
  ].filter((o) => o.toTeamId === userTeamId && !beforeOfferIds.has(o.id));
  const seenOffers = new Set<string>();
  const uniqueOffers = afterOffers.filter((o) => {
    if (seenOffers.has(o.id)) return false;
    seenOffers.add(o.id);
    return true;
  });
  if (uniqueOffers.length > 0) {
    const fromNames = uniqueOffers
      .slice(0, 2)
      .map((o) => {
        const t = after.teams.find((team) => team.id === o.fromTeamId);
        return t ? `${t.city} ${t.name}` : 'A team';
      })
      .join(', ');
    const more = uniqueOffers.length > 2 ? ` and ${uniqueOffers.length - 2} more` : '';
    await present(
      'New trade offer',
      `${fromNames}${more} sent you a trade offer. Tap to review.`,
      'trade-offer',
      after
    );
  }

  // New or worsened injuries on the user's team.
  const beforePlayers = new Map(before.players.map((p) => [p.id, p]));
  const newInjuries = after.players.filter((p) => {
    if (p.teamId !== userTeamId || !p.injury) return false;
    const old = beforePlayers.get(p.id);
    return !old?.injury || old.injury.description !== p.injury.description;
  });
  if (newInjuries.length > 0) {
    const first = newInjuries[0];
    const injury = first.injury!;
    const more = newInjuries.length > 1 ? ` (+${newInjuries.length - 1} more)` : '';
    await present(
      'Injury update',
      `${first.firstName} ${first.lastName}: ${injury.description}${
        injury.seasonEnding ? ' (out for season)' : ` (${injury.daysRemaining}d)`
      }${more}`,
      'injury',
      after
    );
  }

  // User game results from the sim.
  const beforeGames = new Map(before.schedule.map((g) => [g.id, g]));
  const beforePlayoffIds = new Set(
    (before.playoffs?.series ?? []).flatMap((s) => s.games.map((g) => g.gameId))
  );
  const newRegular = after.schedule.filter(
    (g) =>
      g.played &&
      !beforeGames.get(g.id)?.played &&
      (g.homeTeamId === userTeamId || g.awayTeamId === userTeamId)
  );
  const newPlayoff = (after.playoffs?.series ?? []).flatMap((s) =>
    s.games.filter(
      (g) =>
        !beforePlayoffIds.has(g.gameId) &&
        (g.homeTeamId === userTeamId || g.awayTeamId === userTeamId)
    )
  );
  const newGames = [...newRegular, ...newPlayoff].sort(
    (a, b) => (a.gameDay ?? 0) - (b.gameDay ?? 0)
  );
  if (newGames.length > 0) {
    const g = newGames[newGames.length - 1];
    const home = after.teams.find((t) => t.id === g.homeTeamId);
    const away = after.teams.find((t) => t.id === g.awayTeamId);
    const userIsHome = g.homeTeamId === userTeamId;
    const userScore = userIsHome ? g.homeScore ?? 0 : g.awayScore ?? 0;
    const oppScore = userIsHome ? g.awayScore ?? 0 : g.homeScore ?? 0;
    const outcome = userScore === oppScore ? 'Tie' : userScore > oppScore ? 'Win' : 'Loss';
    const prefix =
      newGames.length > 1
        ? `${newGames.length} game days simulated · `
        : '';
    await present(
      'Sim results',
      `${prefix}${outcome} ${userScore}-${oppScore} · ${
        away?.abbreviation ?? 'AWY'
      } at ${home?.abbreviation ?? 'HOM'}`,
      'sim-result',
      after
    );
  }
}
