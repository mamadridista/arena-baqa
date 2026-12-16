// ==================== سیستم امتیازدهی تجمعی، جلوگیری از ثبت تکراری MatchId و محافظت از داده‌های ابری ====================
import {
  ALL_GAME_IDS,
  REWARDS_LARGE_MATCH,
  REWARDS_SMALL_MATCH,
  STORAGE_KEYS,
  toPersianDigits
} from '../config.js';
import { state, saveLocalScoresToStorage } from '../state.js';

let remoteScoreSyncHandler = null;

function createEmptyByGameMap() {
  return {
    quiz: 0,
    words: 0,
    math: 0,
    stroop: 0,
    spy: 0,
    pattern: 0
  };
}

export function setRemoteScoreSyncHandler(handler) {
  remoteScoreSyncHandler = typeof handler === 'function' ? handler : null;
}

// ==================== قفل جلوگیری از ثبت چندباره یک matchId (در برابر Refresh و چند دستگاه) ====================
function getRecordedMatchIds() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.recordedMatches);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function markMatchIdAsRecorded(matchId) {
  if (!matchId) return;
  try {
    const list = getRecordedMatchIds().filter((id) => id !== matchId);
    list.unshift(String(matchId));
    localStorage.setItem(STORAGE_KEYS.recordedMatches, JSON.stringify(list.slice(0, 60)));
  } catch (e) {}
}

export function isMatchAlreadyRecorded(matchId) {
  if (!matchId) return false;
  return getRecordedMatchIds().includes(String(matchId));
}

// ==================== محاسبه رده‌بندی نهایی و امتیازات هر دست ====================
export function calculateMatchStandings(players = [], championId = null) {
  const list = Array.isArray(players) ? [...players] : [];
  if (list.length === 0) return [];

  const totalPlayers = list.length;
  const rewardsTable = totalPlayers >= 4 ? REWARDS_LARGE_MATCH : REWARDS_SMALL_MATCH;

  const sorted = list.sort((a, b) => {
    const aIsChamp = championId && String(a.id) === String(championId);
    const bIsChamp = championId && String(b.id) === String(championId);
    if (aIsChamp && !bIsChamp) return -1;
    if (!aIsChamp && bIsChamp) return 1;

    if (a.alive && !b.alive) return -1;
    if (!a.alive && b.alive) return 1;

    const orderDiff = Number(b.eliminatedOrder || 0) - Number(a.eliminatedOrder || 0);
    if (orderDiff !== 0) return orderDiff;

    const correctDiff = Number(b.correctCount || 0) - Number(a.correctCount || 0);
    if (correctDiff !== 0) return correctDiff;

    return String(a.id).localeCompare(String(b.id));
  });

  return sorted.map((p, index) => {
    const rank = index + 1;
    const earnedPoints = championId === null && rank === 1 ? 0 : Number(rewardsTable[rank] || 0);
    const prevSessionScore = Number(p.sessionScore || 0);
    const sessionScore = prevSessionScore + earnedPoints;

    return {
      id: p.id,
      uid: p.uid || p.id,
      name: p.name || `بازیکن ${rank}`,
      avatar: p.avatar || '🦁',
      isBot: Boolean(p.isBot),
      rank,
      earnedPoints,
      sessionScore,
      correctCount: Number(p.correctCount || 0)
    };
  });
}

// ==================== مدیریت جدول امتیازات محلی ====================
export function loadLocalLeaderboard() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.leaderboard);
    const parsed = raw ? JSON.parse(raw) : [];
    state.leaderboard.localEntries = Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    state.leaderboard.localEntries = [];
  }
  return state.leaderboard.localEntries;
}

function persistLocalLeaderboard() {
  try {
    localStorage.setItem(
      STORAGE_KEYS.leaderboard,
      JSON.stringify(state.leaderboard.localEntries || [])
    );
  } catch (e) {}
}

export function clearLocalLeaderboard() {
  state.leaderboard.localEntries = [];
  try {
    localStorage.removeItem(STORAGE_KEYS.leaderboard);
    localStorage.removeItem(STORAGE_KEYS.recordedMatches);
  } catch (e) {}
  resetLocalSessionScores();
  updateLobbyScoreBadge();
}

// ==================== ثبت ایمن نتایج پایان مسابقه (فقط یک بار به ازای هر matchId) ====================
export async function recordMatchResults({
  matchId = '',
  standings = [],
  game = 'quiz',
  isOnline = false
} = {}) {
  if (!Array.isArray(standings) || standings.length === 0) return false;

  // جلوگیری قطعی از ثبت مجدد امتیاز هنگام Refresh یا دریافت مجدد Snapshot
  if (matchId && isMatchAlreadyRecorded(matchId)) {
    return false;
  }
  if (matchId) {
    markMatchIdAsRecorded(matchId);
  }

  if (!isOnline && Array.isArray(state.localSetupPlayers)) {
    state.localSetupPlayers.forEach((lp) => {
      const found = standings.find((s) => String(s.id) === String(lp.id));
      if (found) {
        lp.sessionScore = Number(found.sessionScore || 0);
      }
    });
    saveLocalScoresToStorage();
  }

  const entries = loadLocalLeaderboard();
  const gameKey = ALL_GAME_IDS.includes(game) ? game : 'quiz';

  standings.forEach((item) => {
    if (item.isBot) return;

    const uid = String(item.uid || item.id);
    const earned = Math.max(0, Number(item.earnedPoints || 0));
    const isWinner = Number(item.rank) === 1 && earned > 0;

    let record = entries.find((e) => String(e.uid) === uid);
    if (!record) {
      record = {
        uid,
        name: item.name || 'بازیکن',
        avatar: item.avatar || '🦁',
        totalScore: 0,
        wins: 0,
        matches: 0,
        byGame: createEmptyByGameMap(),
        updatedAt: Date.now()
      };
      entries.push(record);
    }

    // اگر در دستگاه دیگر امتیاز ابری بالاتری ثبت شده بود، داده ناقص محلی آن را کم نکند
    const globalRef = (state.leaderboard.globalEntries || []).find((g) => String(g.uid) === uid);
    const baseTotal = Math.max(
      Number(record.totalScore || 0),
      Number(globalRef?.totalScore || 0)
    );
    const baseWins = Math.max(Number(record.wins || 0), Number(globalRef?.wins || 0));
    const baseMatches = Math.max(Number(record.matches || 0), Number(globalRef?.matches || 0));

    record.name = item.name || record.name;
    record.avatar = item.avatar || record.avatar;
    record.totalScore = baseTotal + earned;
    record.wins = baseWins + (isWinner ? 1 : 0);
    record.matches = baseMatches + 1;

    const mergedByGame = { ...createEmptyByGameMap() };
    ALL_GAME_IDS.forEach((gId) => {
      mergedByGame[gId] = Math.max(
        Number(record.byGame?.[gId] || 0),
        Number(globalRef?.byGame?.[gId] || 0)
      );
    });
    mergedByGame[gameKey] = Number(mergedByGame[gameKey] || 0) + earned;
    record.byGame = mergedByGame;
    record.updatedAt = Date.now();
  });

  state.leaderboard.localEntries = entries;
  persistLocalLeaderboard();
  updateLobbyScoreBadge();

  const myRecord = entries.find((e) => String(e.uid) === String(state.myUid));
  if (myRecord && remoteScoreSyncHandler) {
    try {
      await remoteScoreSyncHandler(myRecord);
    } catch (e) {}
  }

  return true;
}

export function getSortedLeaderboard(scope = 'global', filter = 'all') {
  const source =
    scope === 'local'
      ? state.leaderboard.localEntries || []
      : state.leaderboard.globalEntries || [];

  return source
    .map((entry) => {
      const rawScore =
        filter === 'all'
          ? Number(entry.totalScore || 0)
          : Number(entry.byGame?.[filter] || 0);
      const displayScore = Number.isFinite(rawScore) ? Math.max(0, rawScore) : 0;

      return {
        ...entry,
        displayScore
      };
    })
    .sort((a, b) => {
      if (b.displayScore !== a.displayScore) return b.displayScore - a.displayScore;
      return Number(b.wins || 0) - Number(a.wins || 0);
    });
}

export function getMyTotalScore() {
  const myUid = String(state.myUid || '');
  const localMe = (state.leaderboard.localEntries || []).find((e) => String(e.uid) === myUid);
  const globalMe = (state.leaderboard.globalEntries || []).find((e) => String(e.uid) === myUid);
  return Math.max(0, Number(localMe?.totalScore || 0), Number(globalMe?.totalScore || 0));
}

export function updateLobbyScoreBadge() {
  const el = document.getElementById('lobby-my-rank-mini');
  if (el) {
    el.textContent = `${toPersianDigits(getMyTotalScore())} امتیاز`;
  }
}

export function resetLocalSessionScores() {
  if (Array.isArray(state.localSetupPlayers)) {
    state.localSetupPlayers.forEach((p) => {
      p.sessionScore = 0;
    });
    saveLocalScoresToStorage();
  }
}