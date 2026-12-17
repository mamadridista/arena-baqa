// ==================== مدیریت راندها، چیدمان تصادفی نوبت در هر راند و چرخه حذفی ====================
import {
  ROUND_BOMB_SECONDS,
  BOMB_LOW_THRESHOLD_SEC,
  BOMB_MIN_TURN_SEC,
  START_COUNTDOWN_SEC,
  ROUND_END_COUNTDOWN_SEC,
  VICTORY_COUNTDOWN_SEC,
  WORD_MAX_LIVES,
  DEFAULT_BOT_DIFFICULTY,
  generateUniqueId
} from '../config.js';
import { state } from '../state.js';
import { getSyncedNow } from './timer.js';
import { calculateMatchStandings } from './scoring.js';

// درهم‌سازی استاندارد Fisher-Yates برای ترتیب تصادفی بازیکنان در ابتدای هر راند
export function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ساخت ساختار بازیکنان در شروع یک مسابقه جدید
export function buildInitialMatchPlayers(rawPlayers) {
  return (rawPlayers || []).map((p, idx) => ({
    id: p.id || p.uid || `p_${idx + 1}`,
    uid: p.uid || p.id || `p_${idx + 1}`,
    name: String(p.name || `بازیکن ${idx + 1}`).trim(),
    avatar: p.avatar || '🦁',
    isBot: Boolean(p.isBot),
    botDifficulty: p.botDifficulty || state.lobby?.botDifficulty || DEFAULT_BOT_DIFFICULTY,
    alive: true,
    eliminatedOrder: null,
    eliminationType: null,
    correctCount: 0,
    passUsed: false,
    hintUsed: false,
    sessionScore: Number(p.sessionScore || 0)
  }));
}

// ساخت وضعیت اولیه شروع مسابقه (فاز شمارش معکوس ۴ ثانیه‌ای)
export function createStartingMatchPayload({ game, rawPlayers, isOnline = false }) {
  const now = getSyncedNow();
  const players = buildInitialMatchPlayers(rawPlayers);
  const randomizedOrder = shuffleArray(players.map((p) => p.id));

  return {
    matchId: generateUniqueId('match'),
    active: true,
    isOnline: Boolean(isOnline),
    game: game || 'quiz',
    phase: 'starting',
    round: 1,
    turnSeq: 1,
    players,
    turnOrder: randomizedOrder,
    turnCursor: 0,
    roundEndsAt: 0,
    countdownEndsAt: now + START_COUNTDOWN_SEC * 1000,
    currentChallenge: null,
    usedQuizIndices: [],
    lastQuizCategory: '',
    usedSpyIndices: [],
    lastStroopSignature: '',
    usedWords: [],
    wordChain: [],
    wordLives: WORD_MAX_LIVES,
    mathStep: 0,
    mathLevel: 1,
    mathInput: '',
    lastElimination: null,
    victoryResults: null
  };
}

// آماده‌سازی شروع یک راند فعال با ترتیب نوبت تصادفی جدید و تایمر ۳۰ ثانیه‌ای
export function buildActiveRoundPayload(matchSnapshot, { isFirstRound = false, initialChallenge = null } = {}) {
  const now = getSyncedNow();
  const players = (matchSnapshot.players || []).map((p) => ({ ...p }));
  const aliveIds = players.filter((p) => p.alive).map((p) => p.id);

  const randomizedTurnOrder = shuffleArray(aliveIds);
  const nextRound = isFirstRound ? 1 : Number(matchSnapshot.round || 1) + 1;

  return {
    ...matchSnapshot,
    active: true,
    phase: 'playing',
    round: nextRound,
    turnSeq: Number(matchSnapshot.turnSeq || 0) + 1,
    players,
    turnOrder: randomizedTurnOrder,
    turnCursor: 0,
    roundEndsAt: now + ROUND_BOMB_SECONDS * 1000,
    countdownEndsAt: 0,
    currentChallenge: initialChallenge,
    usedWords: [],
    wordChain: [],
    wordLives: WORD_MAX_LIVES,
    mathLevel: Math.min(8, nextRound),
    mathInput: '',
    lastElimination: null
  };
}

// پیدا کردن اندیس بازیکن زنده بعدی در آرایه turnOrder
export function findNextAliveCursor(turnOrder, players, currentCursor) {
  const len = Array.isArray(turnOrder) ? turnOrder.length : 0;
  if (len === 0) return 0;

  const aliveSet = new Set((players || []).filter((p) => p.alive).map((p) => p.id));
  if (aliveSet.size === 0) return 0;

  for (let step = 1; step <= len; step++) {
    const candidateIdx = (currentCursor + step) % len;
    if (aliveSet.has(turnOrder[candidateIdx])) {
      return candidateIdx;
    }
  }
  return currentCursor % len;
}

// محاسبه انتقال نوبت پس از پاسخ صحیح یا استفاده از «پاس بمب»
export function computeNextTurnTransition(
  matchSnapshot,
  {
    expectedMatchId = null,
    expectedChallengeId = null,
    expectedActorId = null,
    incrementCorrectForId = null,
    markPassUsedForId = null,
    nextChallenge = null
  } = {}
) {
  if (!matchSnapshot || matchSnapshot.phase !== 'playing') return null;

  if (expectedMatchId && String(matchSnapshot.matchId) !== String(expectedMatchId)) {
    return null;
  }
  if (
    expectedChallengeId &&
    matchSnapshot.currentChallenge?.challengeId &&
    String(matchSnapshot.currentChallenge.challengeId) !== String(expectedChallengeId)
  ) {
    return null;
  }

  const turnOrder = Array.isArray(matchSnapshot.turnOrder) ? [...matchSnapshot.turnOrder] : [];
  const currentCursor = Number(matchSnapshot.turnCursor || 0);
  const activePlayerId = turnOrder[currentCursor];

  if (expectedActorId && String(activePlayerId) !== String(expectedActorId)) {
    return null;
  }

  const activePlayer = (matchSnapshot.players || []).find(
    (p) => String(p.id) === String(activePlayerId)
  );
  if (!activePlayer || !activePlayer.alive) {
    return null;
  }

  if (markPassUsedForId && activePlayer.passUsed) {
    return null;
  }

  const now = getSyncedNow();
  const players = (matchSnapshot.players || []).map((p) => {
    const updated = { ...p };
    if (incrementCorrectForId && String(p.id) === String(incrementCorrectForId)) {
      updated.correctCount = Number(updated.correctCount || 0) + 1;
    }
    if (markPassUsedForId && String(p.id) === String(markPassUsedForId)) {
      updated.passUsed = true;
    }
    return updated;
  });

  const nextCursor = findNextAliveCursor(turnOrder, players, currentCursor);

  const prevEndsAt = Number(matchSnapshot.roundEndsAt || 0);
  const remMs = Math.max(0, prevEndsAt - now);
  let nextRoundEndsAt = prevEndsAt;
  let bonusApplied = false;

  if (remMs > 0 && remMs < BOMB_LOW_THRESHOLD_SEC * 1000) {
    nextRoundEndsAt = now + BOMB_MIN_TURN_SEC * 1000;
    bonusApplied = true;
  }

  const nextPlayerId = turnOrder[nextCursor];
  const nextPlayer = players.find((p) => String(p.id) === String(nextPlayerId)) || null;

  return {
    match: {
      ...matchSnapshot,
      players,
      turnCursor: nextCursor,
      roundEndsAt: nextRoundEndsAt,
      currentChallenge: nextChallenge !== null ? nextChallenge : matchSnapshot.currentChallenge,
      mathInput: ''
    },
    bonusApplied,
    nextPlayer
  };
}

// ثبت حذف بازیکن در پایان راند و بررسی رسیدن به فینال
export function resolveEliminationPayload(
  matchSnapshot,
  {
    playerId,
    expectedMatchId = null,
    expectedChallengeId = null,
    requireActiveTurn = false,
    eliminationType = 'gameplay',
    reason = 'زمان تمام شد!',
    correctAnswer = ''
  } = {}
) {
  if (!matchSnapshot || matchSnapshot.phase !== 'playing' || !playerId) {
    return null;
  }

  if (expectedMatchId && String(matchSnapshot.matchId) !== String(expectedMatchId)) {
    return null;
  }

  if (
    requireActiveTurn &&
    expectedChallengeId &&
    matchSnapshot.currentChallenge?.challengeId &&
    String(matchSnapshot.currentChallenge.challengeId) !== String(expectedChallengeId)
  ) {
    return null;
  }

  const prevPlayers = matchSnapshot.players || [];
  const targetPlayer = prevPlayers.find((p) => String(p.id) === String(playerId));

  if (!targetPlayer || !targetPlayer.alive) {
    return null;
  }

  if (requireActiveTurn) {
    const order = Array.isArray(matchSnapshot.turnOrder) ? matchSnapshot.turnOrder : [];
    const cursor = Number(matchSnapshot.turnCursor || 0);
    const currentTurnId = order[cursor];
    if (String(currentTurnId) !== String(playerId)) {
      return null;
    }
  }

  const now = getSyncedNow();
  const alreadyEliminatedCount = prevPlayers.filter((p) => !p.alive).length;

  const eliminatedPlayer = {
    ...targetPlayer,
    alive: false,
    eliminatedOrder: alreadyEliminatedCount + 1,
    eliminationType
  };

  const players = prevPlayers.map((p) =>
    String(p.id) === String(playerId) ? eliminatedPlayer : { ...p }
  );

  const aliveSurvivors = players.filter((p) => p.alive);

  if (aliveSurvivors.length <= 1) {
    const championId = aliveSurvivors.length === 1 ? aliveSurvivors[0].id : null;
    const standings = calculateMatchStandings(players, championId);

    const updatedPlayersWithScores = players.map((p) => {
      const st = standings.find((item) => String(item.id) === String(p.id));
      return st ? { ...p, sessionScore: st.sessionScore } : p;
    });

    return {
      isMatchOver: true,
      match: {
        ...matchSnapshot,
        phase: 'victory',
        players: updatedPlayersWithScores,
        roundEndsAt: 0,
        countdownEndsAt: now + VICTORY_COUNTDOWN_SEC * 1000,
        lastElimination: {
          id: eliminatedPlayer.id,
          name: eliminatedPlayer.name,
          avatar: eliminatedPlayer.avatar,
          eliminationType,
          reason,
          correctAnswer
        },
        victoryResults: {
          winner: championId ? standings[0] || null : null,
          standings
        }
      }
    };
  }

  return {
    isMatchOver: false,
    match: {
      ...matchSnapshot,
      phase: 'round_end',
      players,
      roundEndsAt: 0,
      countdownEndsAt: now + ROUND_END_COUNTDOWN_SEC * 1000,
      lastElimination: {
        id: eliminatedPlayer.id,
        name: eliminatedPlayer.name,
        avatar: eliminatedPlayer.avatar,
        eliminationType,
        reason,
        correctAnswer
      }
    }
  };
}

// اعمال وضعیت دریافت‌شده روی state محلی برنامه
export function applyMatchSnapshotToState(matchSnapshot) {
  if (!matchSnapshot) return;
  Object.assign(state.match, {
    matchId: matchSnapshot.matchId || state.match.matchId,
    active: Boolean(matchSnapshot.active),
    isOnline: Boolean(matchSnapshot.isOnline),
    game: matchSnapshot.game || state.match.game,
    phase: matchSnapshot.phase || 'idle',
    round: Number(matchSnapshot.round || 1),
    turnSeq: Number(matchSnapshot.turnSeq || 0),
    players: Array.isArray(matchSnapshot.players) ? matchSnapshot.players : [],
    turnOrder: Array.isArray(matchSnapshot.turnOrder) ? matchSnapshot.turnOrder : [],
    turnCursor: Number(matchSnapshot.turnCursor || 0),
    roundEndsAt: Number(matchSnapshot.roundEndsAt || 0),
    countdownEndsAt: Number(matchSnapshot.countdownEndsAt || 0),
    currentChallenge: matchSnapshot.currentChallenge || null,
    usedQuizIndices: Array.isArray(matchSnapshot.usedQuizIndices) ? matchSnapshot.usedQuizIndices : [],
    lastQuizCategory: matchSnapshot.lastQuizCategory || '',
    usedSpyIndices: Array.isArray(matchSnapshot.usedSpyIndices) ? matchSnapshot.usedSpyIndices : [],
    lastStroopSignature: matchSnapshot.lastStroopSignature || '',
    usedWords: Array.isArray(matchSnapshot.usedWords) ? matchSnapshot.usedWords : [],
    wordChain: Array.isArray(matchSnapshot.wordChain) ? matchSnapshot.wordChain : [],
    wordLives: matchSnapshot.wordLives !== undefined ? Number(matchSnapshot.wordLives) : WORD_MAX_LIVES,
    mathStep: Number(matchSnapshot.mathStep || 0),
    mathLevel: Number(matchSnapshot.mathLevel || 1),
    mathInput: typeof matchSnapshot.mathInput === 'string' ? matchSnapshot.mathInput : '',
    lastElimination: matchSnapshot.lastElimination || null,
    victoryResults: matchSnapshot.victoryResults || null
  });
}
