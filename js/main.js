// ==================== نقطه ورود اصلی برنامه، اعتبارسنجی یکتا، پاکسازی چرخه عمر و کلید جواب امن ====================
import {
  BOT_DELAY_MIN_MS,
  BOT_DELAY_MAX_MS,
  DEFAULT_BOT_DIFFICULTY,
  NETWORK_TIME_TOLERANCE_MS,
  getBotConfig
} from './config.js';
import {
  state,
  getAlivePlayers,
  getCurrentTurnPlayer,
  isMyOnlineTurn,
  amIOnlineHost,
  clearMatchTimers,
  resetMatchState
} from './state.js';
import {
  initTelegram,
  haptic,
  setupTelegramBackButton,
  parseStartPayload
} from './telegram.js';
import { sfx, syncSoundButtons, toggleSound } from './audio.js';
import {
  getSyncedNow,
  getRemainingMs,
  showBonusTimeEffect,
  stopBombTimer,
  startRoundBombTimer,
  stopOverlayCountdown
} from './core/timer.js';
import {
  createStartingMatchPayload,
  buildActiveRoundPayload,
  computeNextTurnTransition,
  resolveEliminationPayload,
  applyMatchSnapshotToState
} from './core/roundManager.js';
import {
  loadLocalLeaderboard,
  recordMatchResults,
  resetLocalSessionScores,
  updateLobbyScoreBadge
} from './core/scoring.js';
import { initFirebase, getRoomDocRef, doc, setDoc } from './online/firebase.js';
import {
  setRoomCallbacks,
  createOnlineRoom,
  joinOnlineRoom,
  leaveOnlineRoom,
  resetOnlineRoomScores,
  startOnlineMatch,
  commitOnlineMatchTransaction,
  returnOnlineRoomToWaiting,
  refreshUserPreviousActiveRooms,
  getActiveSessionRoomCode,
  removeUserVisitedRoom
} from './online/roomService.js';
import {
  sendLiveReaction,
  handleIncomingRoomReaction
} from './online/reactions.js';
import {
  ensureQuizDataLoaded,
  createQuizChallenge,
  evaluateQuizAnswer,
  renderQuizChallenge,
  bindQuizEvents,
  pickQuizBotAnswer
} from './games/quiz.js';
import {
  ensureWordsDataLoaded,
  createInitialWordChallenge,
  createNextWordChallenge,
  hideWordInlineAlert,
  cleanupWordsGame,
  bindWordsEvents,
  pickWordBotMove
} from './games/words.js';
import {
  createMathChallenge,
  evaluateMathAnswer,
  computeContinuousMathLevel,
  bindMathEvents,
  pickMathBotAnswer
} from './games/math.js';
import {
  createStroopChallenge,
  evaluateStroopAnswer,
  recordStroopTelemetry,
  cleanupStroopGame,
  bindStroopEvents,
  pickStroopBotAnswer
} from './games/stroop.js';
import {
  createSpyChallenge,
  evaluateSpyAnswer,
  renderSpyChallenge,
  cleanupSpyGame,
  bindSpyEvents,
  pickSpyBotAnswer
} from './games/spy.js';
import {
  createPatternChallenge,
  evaluatePatternSequence,
  cleanupPatternGame,
  bindPatternEvents,
  pickPatternBotAnswer
} from './games/pattern.js';
import {
  hideSplashScreen,
  showScreen,
  showFeedbackToast,
  setLobbyPlayMode,
  setLobbySelectedGame,
  syncOnlineProfileInputs,
  renderLocalPlayersSetup,
  renderOpenRoomsList,
  bindLobbyEvents
} from './ui/screens.js';
import {
  renderOnlineRoomView,
  bindRoomViewEvents
} from './ui/roomView.js';
import {
  renderGameHUD,
  renderActiveChallengeView,
  hideStartCountdownOverlay,
  showStartCountdownOverlay,
  hideRoundEndModal,
  showRoundEndModal,
  stopVictoryConfetti,
  showVictoryScreen,
  bindGameViewEvents
} from './ui/gameView.js';
import {
  isAnyModalOpen,
  closeAllModals,
  openConfirmModal,
  bindModalEvents
} from './ui/modals.js';

let lastPhaseSignature = '';
let lastVictoryRecordedSignature = '';
let lastRoundEndsAtObserved = 0;
let lastWordsStateSignature = '';
let turnSubmissionInFlight = false;
let activeAnswerKey = null;

// پاکسازی کامل تایمرها و وضعیت‌های داخلی تمام ۶ بازی
function cleanupAllMiniGames() {
  cleanupPatternGame();
  cleanupStroopGame();
  cleanupWordsGame();
  cleanupSpyGame();
}

// ذخیره کلید پاسخ در زیرکالکشن محرمانه اتاق یا حافظه ایزوله (جدا از publicChallenge)
async function persistAnswerKeyForChallenge(matchSnapshot, answerKey) {
  activeAnswerKey = answerKey || null;
  state.match.localAnswerKey = !matchSnapshot.isOnline ? answerKey || null : null;

  if (matchSnapshot.isOnline && state.fb.db && state.online.roomCode && answerKey) {
    try {
      const secretRef = doc(
        getRoomDocRef(state.online.roomCode),
        'secrets',
        'current_challenge'
      );
      await setDoc(secretRef, {
        matchId: matchSnapshot.matchId,
        challengeId: answerKey.challengeId,
        type: answerKey.type,
        answerKey,
        updatedAtMs: getSyncedNow()
      });
    } catch (e) {
      console.warn('Secret key write skipped:', e?.message || e);
    }
  }
}

// ارزیابی پاسخ از طریق Worker سمت سرور یا ارزیابی محلی ایمن
async function verifyChallengeAnswer({
  challenge,
  payload,
  botDecision = null
}) {
  if (!challenge) {
    return { isCorrect: false, correctAnswer: '' };
  }

  const botCfg = getBotConfig();
  if (state.match.isOnline && botCfg.verifyWorkerUrl && !botDecision) {
    try {
      const res = await fetch(`${botCfg.verifyWorkerUrl.replace(/\/$/, '')}/api/verify-answer`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomCode: state.online.roomCode,
          matchId: state.match.matchId,
          challengeId: challenge.challengeId,
          game: challenge.type,
          actorUid: state.myUid,
          initData: state.tg.initDataRaw || '',
          submission: payload
        })
      });
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data.isCorrect === 'boolean') {
          return {
            isCorrect: data.isCorrect,
            correctAnswer: data.correctAnswer || '',
            reveal: data.reveal || null
          };
        }
      }
    } catch (err) {
      console.warn('Server answer verification fallback:', err?.message || err);
    }
  }

  const key = activeAnswerKey || state.match.localAnswerKey;

  if (botDecision) {
    return {
      isCorrect: Boolean(botDecision.isCorrect),
      correctAnswer: key?.correctAnswer || '',
      reveal: key || null
    };
  }

  if (challenge.type === 'quiz') {
    const evalRes = evaluateQuizAnswer(key, payload.chosenIndex);
    return {
      isCorrect: Boolean(evalRes?.isCorrect),
      correctAnswer: evalRes?.correctAnswer || '',
      reveal: evalRes
    };
  }

  if (challenge.type === 'math') {
    const evalRes = evaluateMathAnswer(key, payload.userAnswer);
    return {
      isCorrect: Boolean(evalRes?.isCorrect),
      correctAnswer: evalRes?.correctAnswer || '',
      reveal: evalRes
    };
  }

  if (challenge.type === 'stroop') {
    const evalRes = evaluateStroopAnswer(key, payload.chosenColorId);
    recordStroopTelemetry(challenge.mode, Boolean(evalRes?.isCorrect));
    return {
      isCorrect: Boolean(evalRes?.isCorrect),
      correctAnswer: evalRes?.correctAnswer || '',
      reveal: evalRes
    };
  }

  if (challenge.type === 'spy') {
    const evalRes = evaluateSpyAnswer(key, payload.chosenIndex);
    return {
      isCorrect: Boolean(evalRes?.isCorrect),
      correctAnswer: evalRes?.correctAnswer || '',
      reveal: evalRes
    };
  }

  if (challenge.type === 'pattern') {
    const evalRes = evaluatePatternSequence(key, payload.submittedSequence);
    return {
      isCorrect: Boolean(evalRes?.isCorrect),
      correctAnswer: evalRes?.correctAnswer || '',
      reveal: evalRes
    };
  }

  return { isCorrect: false, correctAnswer: '' };
}

// ==================== ساخت چالش جدید متناسب با نوع بازی (هر ۶ بازی) ====================
async function generateChallengeForMatch(matchSnapshot, { isRoundStart = false, acceptedWord = '' } = {}) {
  const game = matchSnapshot.game || 'quiz';

  if (game === 'quiz') {
    const used = Array.isArray(matchSnapshot.usedQuizIndices)
      ? [...matchSnapshot.usedQuizIndices]
      : [];
    const built = await createQuizChallenge(used, {
      round: matchSnapshot.round || 1,
      lastCategory: matchSnapshot.lastQuizCategory || ''
    });
    return {
      challenge: built.publicChallenge,
      answerKey: built.answerKey,
      updatedUsedQuizIndices: used,
      lastQuizCategory: built.category
    };
  }

  if (game === 'words') {
    if (isRoundStart) {
      const built = await createInitialWordChallenge();
      return {
        challenge: built,
        answerKey: { challengeId: built.challengeId, type: 'words', correctAnswer: '' },
        initialWordChain: built.seedWord ? [built.seedWord] : []
      };
    }
    const usedWords = Array.isArray(matchSnapshot.usedWords) ? matchSnapshot.usedWords : [];
    const chain = Array.isArray(matchSnapshot.wordChain) ? matchSnapshot.wordChain : [];
    const anchorWord = acceptedWord || chain[chain.length - 1] || '';
    const built = await createNextWordChallenge(anchorWord, usedWords);
    return {
      challenge: built,
      answerKey: { challengeId: built.challengeId, type: 'words', correctAnswer: '' }
    };
  }

  if (game === 'math') {
    const level = computeContinuousMathLevel(matchSnapshot.round || 1, matchSnapshot.mathStep || 0);
    const built = createMathChallenge(level);
    return {
      challenge: built.publicChallenge,
      answerKey: built.answerKey
    };
  }

  if (game === 'spy') {
    const usedSpy = Array.isArray(matchSnapshot.usedSpyIndices)
      ? [...matchSnapshot.usedSpyIndices]
      : [];
    const built = createSpyChallenge(usedSpy, matchSnapshot.round || 1);
    return {
      challenge: built.publicChallenge,
      answerKey: built.answerKey,
      updatedUsedSpyIndices: usedSpy
    };
  }

  if (game === 'pattern') {
    const roundNum = Math.max(1, Number(matchSnapshot.round || 1));
    const built = createPatternChallenge(roundNum);
    return {
      challenge: built.publicChallenge,
      answerKey: built.answerKey
    };
  }

  const built = createStroopChallenge(matchSnapshot.lastStroopSignature || '');
  return {
    challenge: built.publicChallenge,
    answerKey: built.answerKey,
    lastStroopSignature: built.signature
  };
}

async function preloadGameAssets(game) {
  if (game === 'quiz') {
    await ensureQuizDataLoaded();
  } else if (game === 'words') {
    await ensureWordsDataLoaded();
  }
}

// ==================== مدیریت هوشمند نوبت ربات‌ها ====================
function cancelBotTurn() {
  if (state.timers.botTimeout) {
    clearTimeout(state.timers.botTimeout);
    state.timers.botTimeout = null;
  }
}

function scheduleBotTurnIfNeeded() {
  cancelBotTurn();

  if (!state.match.active || state.match.phase !== 'playing') return;
  if (state.match.isOnline && !amIOnlineHost()) return;

  const current = getCurrentTurnPlayer();
  if (!current || !current.isBot || !current.alive) return;

  const remMs = getRemainingMs(state.match.roundEndsAt);
  if (remMs <= 350) return;

  const difficulty = current.botDifficulty || state.lobby.botDifficulty || DEFAULT_BOT_DIFFICULTY;
  const speedFactor = difficulty === 'hard' ? 0.76 : difficulty === 'easy' ? 1.28 : 1.0;
  const extraPatternDelay = state.match.game === 'pattern' ? 1400 : 0;

  const rawDelay =
    extraPatternDelay +
    Math.round(
      (BOT_DELAY_MIN_MS + Math.random() * (BOT_DELAY_MAX_MS - BOT_DELAY_MIN_MS)) * speedFactor
    );
  const delay = Math.min(rawDelay, Math.max(450, remMs - 250));

  const expectedMatchId = state.match.matchId;
  const expectedChallengeId = state.match.currentChallenge?.challengeId;
  const expectedRound = state.match.round;
  const expectedTurnCursor = state.match.turnCursor;
  const expectedTurnSeq = state.match.turnSeq;
  const expectedBotId = current.id;

  state.timers.botTimeout = setTimeout(async () => {
    state.timers.botTimeout = null;

    if (!state.match.active || state.match.phase !== 'playing') return;
    if (
      state.match.matchId !== expectedMatchId ||
      state.match.currentChallenge?.challengeId !== expectedChallengeId ||
      state.match.round !== expectedRound ||
      state.match.turnCursor !== expectedTurnCursor ||
      state.match.turnSeq !== expectedTurnSeq
    ) {
      return;
    }
    if (state.match.isOnline && !amIOnlineHost()) return;

    const botNow = getCurrentTurnPlayer();
    if (!botNow || botNow.id !== expectedBotId || !botNow.isBot || !botNow.alive) return;
    if (getRemainingMs(state.match.roundEndsAt) <= 100) return;

    const challenge = state.match.currentChallenge;
    const key = activeAnswerKey || state.match.localAnswerKey;
    const game = state.match.game;

    if (game === 'quiz') {
      const chosenIdx = pickQuizBotAnswer(challenge, key, difficulty);
      const verdict = await verifyChallengeAnswer({
        challenge,
        payload: { chosenIndex: chosenIdx },
        botDecision: { isCorrect: chosenIdx === key?.correctIndex }
      });
      if (verdict.isCorrect) {
        sfx.success();
        await handleCorrectTurnMove({
          expectedMatchId,
          expectedChallengeId,
          expectedActorId: botNow.id,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq
        });
      } else {
        sfx.error();
        await handleEliminationMove({
          playerId: botNow.id,
          expectedMatchId,
          expectedChallengeId,
          requireActiveTurn: true,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq,
          eliminationType: 'gameplay',
          reason: `${botNow.name} پاسخ اشتباه داد!`,
          correctAnswer: verdict.correctAnswer
        });
      }
      return;
    }

    if (game === 'words') {
      const move = await pickWordBotMove(challenge, state.match.usedWords, difficulty);
      if (
        state.match.matchId !== expectedMatchId ||
        state.match.currentChallenge?.challengeId !== expectedChallengeId ||
        getCurrentTurnPlayer()?.id !== expectedBotId
      ) {
        return;
      }
      if (move.success && move.word) {
        sfx.success();
        await handleCorrectTurnMove({
          acceptedWord: move.word,
          expectedMatchId,
          expectedChallengeId,
          expectedActorId: botNow.id,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq
        });
      } else {
        sfx.error();
        await handleEliminationMove({
          playerId: botNow.id,
          expectedMatchId,
          expectedChallengeId,
          requireActiveTurn: true,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq,
          eliminationType: 'gameplay',
          reason: `${botNow.name} ${move.reason || 'کلمه‌ای پیدا نکرد!'}`,
          correctAnswer: ''
        });
      }
      return;
    }

    if (game === 'math') {
      const res = pickMathBotAnswer(challenge, key, difficulty);
      if (res.isCorrect) {
        sfx.success();
        await handleCorrectTurnMove({
          expectedMatchId,
          expectedChallengeId,
          expectedActorId: botNow.id,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq
        });
      } else {
        sfx.error();
        await handleEliminationMove({
          playerId: botNow.id,
          expectedMatchId,
          expectedChallengeId,
          requireActiveTurn: true,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq,
          eliminationType: 'gameplay',
          reason: `${botNow.name} پاسخ اشتباه داد!`,
          correctAnswer: key?.correctAnswer || ''
        });
      }
      return;
    }

    if (game === 'stroop') {
      const chosenColorId = pickStroopBotAnswer(challenge, key, difficulty);
      if (chosenColorId === key?.correctColorId) {
        sfx.success();
        await handleCorrectTurnMove({
          expectedMatchId,
          expectedChallengeId,
          expectedActorId: botNow.id,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq
        });
      } else {
        sfx.error();
        await handleEliminationMove({
          playerId: botNow.id,
          expectedMatchId,
          expectedChallengeId,
          requireActiveTurn: true,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq,
          eliminationType: 'gameplay',
          reason: `${botNow.name} رنگ اشتباه زد!`,
          correctAnswer: key?.correctAnswer || ''
        });
      }
      return;
    }

    if (game === 'spy') {
      const chosenIdx = pickSpyBotAnswer(challenge, key, difficulty);
      if (chosenIdx === key?.spyIndex) {
        sfx.success();
        await handleCorrectTurnMove({
          expectedMatchId,
          expectedChallengeId,
          expectedActorId: botNow.id,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq
        });
      } else {
        sfx.error();
        await handleEliminationMove({
          playerId: botNow.id,
          expectedMatchId,
          expectedChallengeId,
          requireActiveTurn: true,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq,
          eliminationType: 'gameplay',
          reason: `${botNow.name} جاسوس را اشتباه حدس زد!`,
          correctAnswer: key?.correctAnswer || ''
        });
      }
      return;
    }

    if (game === 'pattern') {
      const res = pickPatternBotAnswer(challenge, difficulty);
      if (res.isCorrect) {
        sfx.success();
        await handleCorrectTurnMove({
          expectedMatchId,
          expectedChallengeId,
          expectedActorId: botNow.id,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq
        });
      } else {
        sfx.error();
        await handleEliminationMove({
          playerId: botNow.id,
          expectedMatchId,
          expectedChallengeId,
          requireActiveTurn: true,
          expectedRound,
          expectedCursor: expectedTurnCursor,
          expectedSeq: expectedTurnSeq,
          eliminationType: 'gameplay',
          reason: `${botNow.name} ترتیب الگو را اشتباه زد!`,
          correctAnswer: key?.correctAnswer || ''
        });
      }
    }
  }, delay);
}

// ==================== مدیریت تایمر ۳۰ ثانیه‌ای راند و انقضای زمان ====================
function beginBombLoopForCurrentMatch() {
  startRoundBombTimer({
    onExpire: async () => {
      try {
        if (!state.match.active || state.match.phase !== 'playing') return;
        const victim = getCurrentTurnPlayer();
        if (!victim || !victim.alive) return;

        const expectedMatchId = state.match.matchId;
        const expectedChallengeId = state.match.currentChallenge?.challengeId;
        const expectedVictimId = victim.id;
        const expectedRound = state.match.round;
        const expectedCursor = state.match.turnCursor;
        const expectedSeq = state.match.turnSeq;
        const correctAns =
          (activeAnswerKey || state.match.localAnswerKey)?.correctAnswer || '';

        if (!state.match.isOnline || amIOnlineHost()) {
          await handleEliminationMove({
            playerId: expectedVictimId,
            expectedMatchId,
            expectedChallengeId,
            requireActiveTurn: true,
            expectedRound,
            expectedCursor,
            expectedSeq,
            eliminationType: 'timeout',
            reason: 'زمان بمب تمام شد!',
            correctAnswer: correctAns
          });
          return;
        }

        setTimeout(async () => {
          try {
            if (!state.match.active || state.match.phase !== 'playing') return;
            if (
              state.match.matchId !== expectedMatchId ||
              state.match.round !== expectedRound ||
              state.match.turnCursor !== expectedCursor ||
              state.match.turnSeq !== expectedSeq
            ) {
              return;
            }
            if (getRemainingMs(state.match.roundEndsAt) > 0) return;

            await handleEliminationMove({
              playerId: expectedVictimId,
              expectedMatchId,
              expectedChallengeId,
              requireActiveTurn: true,
              expectedRound,
              expectedCursor,
              expectedSeq,
              eliminationType: 'timeout',
              reason: 'زمان بمب تمام شد!',
              correctAnswer: correctAns
            });
          } catch (err) {
            console.warn('Fallback expiration skipped:', err?.message || err);
          }
        }, 1600);
      } catch (err) {
        console.warn('Bomb expiration skipped:', err?.message || err);
      }
    }
  });
}

// ==================== ثبت حرکت صحیح / پاس بمب با اعتبارسنجی کامل ====================
async function handleCorrectTurnMove({
  acceptedWord = '',
  isPass = false,
  expectedMatchId = null,
  expectedChallengeId = null,
  expectedActorId = null,
  expectedRound = null,
  expectedCursor = null,
  expectedSeq = null
} = {}) {
  if (!state.match.active || state.match.phase !== 'playing') return;
  if (turnSubmissionInFlight) return;

  const current = getCurrentTurnPlayer();
  if (!current || !current.alive) return;

  const matchIdCheck = expectedMatchId || state.match.matchId;
  const challengeIdCheck = expectedChallengeId || state.match.currentChallenge?.challengeId;
  const actorIdCheck = expectedActorId || current.id;
  const roundCheck = expectedRound !== null ? expectedRound : state.match.round;
  const cursorCheck = expectedCursor !== null ? expectedCursor : state.match.turnCursor;
  const seqCheck = expectedSeq !== null ? expectedSeq : state.match.turnSeq;

  if (
    state.match.matchId !== matchIdCheck ||
    state.match.currentChallenge?.challengeId !== challengeIdCheck ||
    String(current.id) !== String(actorIdCheck)
  ) {
    return;
  }

  const remMs = getRemainingMs(state.match.roundEndsAt);
  if (Number(state.match.roundEndsAt || 0) > 0 && remMs <= -NETWORK_TIME_TOLERANCE_MS) {
    return;
  }

  turnSubmissionInFlight = true;
  cancelBotTurn();

  try {
    const isWords = state.match.game === 'words';
    const isMath = state.match.game === 'math';

    const prevUsedWords = Array.isArray(state.match.usedWords) ? [...state.match.usedWords] : [];
    const prevWordChain = Array.isArray(state.match.wordChain) ? [...state.match.wordChain] : [];
    if (isWords && acceptedWord) {
      prevUsedWords.push(acceptedWord);
      prevWordChain.push(acceptedWord);
    }

    const nextMathStep = isMath && !isPass
      ? Number(state.match.mathStep || 0) + 1
      : Number(state.match.mathStep || 0);
    const nextMathLevel = isMath
      ? computeContinuousMathLevel(state.match.round || 1, nextMathStep)
      : state.match.mathLevel;

    const tempSnapshot = {
      ...state.match,
      usedWords: prevUsedWords,
      wordChain: prevWordChain,
      mathStep: nextMathStep,
      mathLevel: nextMathLevel
    };

    const builtNext = await generateChallengeForMatch(tempSnapshot, {
      isRoundStart: false,
      acceptedWord
    });

    if (
      !state.match.active ||
      state.match.phase !== 'playing' ||
      state.match.matchId !== matchIdCheck ||
      state.match.currentChallenge?.challengeId !== challengeIdCheck ||
      getCurrentTurnPlayer()?.id !== actorIdCheck ||
      getCurrentTurnPlayer()?.alive !== true
    ) {
      return;
    }

    if (!state.match.isOnline) {
      const transition = computeNextTurnTransition(tempSnapshot, {
        expectedMatchId: matchIdCheck,
        expectedChallengeId: challengeIdCheck,
        expectedActorId: actorIdCheck,
        incrementCorrectForId: isPass ? null : actorIdCheck,
        markPassUsedForId: isPass ? actorIdCheck : null,
        nextChallenge: builtNext.challenge
      });
      if (!transition) return;

      const nextMatch = {
        ...transition.match,
        turnSeq: Number(state.match.turnSeq || 0) + 1,
        usedQuizIndices: builtNext.updatedUsedQuizIndices || tempSnapshot.usedQuizIndices,
        lastQuizCategory: builtNext.lastQuizCategory || tempSnapshot.lastQuizCategory,
        usedSpyIndices: builtNext.updatedUsedSpyIndices || tempSnapshot.usedSpyIndices,
        lastStroopSignature: builtNext.lastStroopSignature || tempSnapshot.lastStroopSignature
      };

      cleanupAllMiniGames();
      await persistAnswerKeyForChallenge(nextMatch, builtNext.answerKey);
      applyMatchSnapshotToState(nextMatch);
      hideWordInlineAlert();

      if (transition.bonusApplied) {
        showBonusTimeEffect();
      } else if (isPass) {
        showFeedbackToast(`⚡ بمب به ${transition.nextPlayer?.name || 'نفر بعدی'} پاس داده شد!`, 'warning');
      }

      renderGameHUD();
      renderActiveChallengeView();
      scheduleBotTurnIfNeeded();
      return;
    }

    await persistAnswerKeyForChallenge(state.match, builtNext.answerKey);

    await commitOnlineMatchTransaction((remoteMatch) => {
      if (
        !remoteMatch ||
        remoteMatch.phase !== 'playing' ||
        String(remoteMatch.matchId) !== String(matchIdCheck) ||
        String(remoteMatch.currentChallenge?.challengeId) !== String(challengeIdCheck) ||
        remoteMatch.round !== roundCheck ||
        remoteMatch.turnCursor !== cursorCheck ||
        Number(remoteMatch.turnSeq || 0) !== Number(seqCheck || 0)
      ) {
        return null;
      }

      const mergedSnapshot = {
        ...remoteMatch,
        usedWords:
          isWords && acceptedWord ? [...(remoteMatch.usedWords || []), acceptedWord] : remoteMatch.usedWords,
        wordChain:
          isWords && acceptedWord ? [...(remoteMatch.wordChain || []), acceptedWord] : remoteMatch.wordChain,
        mathStep: nextMathStep,
        mathLevel: nextMathLevel
      };

      const transition = computeNextTurnTransition(mergedSnapshot, {
        expectedMatchId: matchIdCheck,
        expectedChallengeId: challengeIdCheck,
        expectedActorId: actorIdCheck,
        incrementCorrectForId: isPass ? null : actorIdCheck,
        markPassUsedForId: isPass ? actorIdCheck : null,
        nextChallenge: builtNext.challenge
      });

      if (!transition) return null;

      return {
        ...transition.match,
        usedQuizIndices: builtNext.updatedUsedQuizIndices || remoteMatch.usedQuizIndices,
        lastQuizCategory: builtNext.lastQuizCategory || remoteMatch.lastQuizCategory,
        usedSpyIndices: builtNext.updatedUsedSpyIndices || remoteMatch.usedSpyIndices,
        lastStroopSignature: builtNext.lastStroopSignature || remoteMatch.lastStroopSignature
      };
    });
  } catch (err) {
    console.error('Turn submission failed:', err);
    showFeedbackToast('خطا در ثبت پاسخ روی سرور؛ دوباره تلاش کنید', 'error');
    if (state.match.active && state.match.phase === 'playing') {
      renderActiveChallengeView();
    }
  } finally {
    turnSubmissionInFlight = false;
  }
}

// ==================== ثبت حذف بازیکن با بررسی کامل ====================
async function handleEliminationMove({
  playerId = null,
  expectedMatchId = null,
  expectedChallengeId = null,
  requireActiveTurn = true,
  expectedRound = null,
  expectedCursor = null,
  expectedSeq = null,
  eliminationType = 'gameplay',
  reason = 'زمان تمام شد!',
  correctAnswer = ''
} = {}) {
  if (!state.match.active || state.match.phase !== 'playing') return;

  const targetId = playerId || getCurrentTurnPlayer()?.id;
  if (!targetId) return;

  const matchIdCheck = expectedMatchId || state.match.matchId;
  const challengeIdCheck = expectedChallengeId || state.match.currentChallenge?.challengeId;
  const roundCheck = expectedRound !== null ? expectedRound : state.match.round;
  const cursorCheck = expectedCursor !== null ? expectedCursor : state.match.turnCursor;
  const seqCheck = expectedSeq !== null ? expectedSeq : state.match.turnSeq;

  cancelBotTurn();
  stopBombTimer();

  if (!state.match.isOnline) {
    const resolved = resolveEliminationPayload(state.match, {
      playerId: targetId,
      expectedMatchId: matchIdCheck,
      expectedChallengeId: challengeIdCheck,
      requireActiveTurn,
      eliminationType,
      reason,
      correctAnswer
    });
    if (!resolved) return;

    cleanupAllMiniGames();
    activeAnswerKey = null;
    applyMatchSnapshotToState({
      ...resolved.match,
      turnSeq: Number(state.match.turnSeq || 0) + 1
    });
    sfx.boom();
    haptic('heavy');
    syncUIWithMatchPhase(true);
    return;
  }

  try {
    await commitOnlineMatchTransaction((remoteMatch) => {
      if (
        !remoteMatch ||
        remoteMatch.phase !== 'playing' ||
        String(remoteMatch.matchId) !== String(matchIdCheck) ||
        remoteMatch.round !== roundCheck ||
        (requireActiveTurn && remoteMatch.turnCursor !== cursorCheck) ||
        Number(remoteMatch.turnSeq || 0) !== Number(seqCheck || 0)
      ) {
        return null;
      }

      const resolved = resolveEliminationPayload(remoteMatch, {
        playerId: targetId,
        expectedMatchId: matchIdCheck,
        expectedChallengeId: challengeIdCheck,
        requireActiveTurn,
        eliminationType,
        reason,
        correctAnswer
      });

      return resolved ? resolved.match : null;
    });
  } catch (err) {
    console.error('Elimination transaction failed:', err);
    showFeedbackToast('خطای همگام‌سازی حذف بازیکن با سرور', 'error');
  }
}

// ==================== شروع راند جدید ====================
async function startNextActiveRound({ isFirstRound = false } = {}) {
  if (!state.match.active) return;

  const matchIdCheck = state.match.matchId;
  const builtNext = await generateChallengeForMatch(state.match, { isRoundStart: true });

  if (!state.match.active || state.match.matchId !== matchIdCheck) return;

  if (!state.match.isOnline) {
    const nextMatch = buildActiveRoundPayload(state.match, {
      isFirstRound,
      initialChallenge: builtNext.challenge
    });
    if (builtNext.updatedUsedQuizIndices) nextMatch.usedQuizIndices = builtNext.updatedUsedQuizIndices;
    if (builtNext.lastQuizCategory) nextMatch.lastQuizCategory = builtNext.lastQuizCategory;
    if (builtNext.updatedUsedSpyIndices) nextMatch.usedSpyIndices = builtNext.updatedUsedSpyIndices;
    if (builtNext.lastStroopSignature) nextMatch.lastStroopSignature = builtNext.lastStroopSignature;
    if (builtNext.initialWordChain) {
      nextMatch.usedWords = [...builtNext.initialWordChain];
      nextMatch.wordChain = [...builtNext.initialWordChain];
    }

    cleanupAllMiniGames();
    await persistAnswerKeyForChallenge(nextMatch, builtNext.answerKey);
    applyMatchSnapshotToState(nextMatch);
    syncUIWithMatchPhase(true);
    return;
  }

  const expectedPhase = isFirstRound ? 'starting' : 'round_end';
  const expectedRound = state.match.round;

  try {
    await persistAnswerKeyForChallenge(state.match, builtNext.answerKey);

    await commitOnlineMatchTransaction((remoteMatch) => {
      if (
        !remoteMatch ||
        String(remoteMatch.matchId) !== String(matchIdCheck) ||
        remoteMatch.phase !== expectedPhase ||
        remoteMatch.round !== expectedRound
      ) {
        return null;
      }

      const nextMatch = buildActiveRoundPayload(remoteMatch, {
        isFirstRound,
        initialChallenge: builtNext.challenge
      });
      if (builtNext.updatedUsedQuizIndices) nextMatch.usedQuizIndices = builtNext.updatedUsedQuizIndices;
      if (builtNext.lastQuizCategory) nextMatch.lastQuizCategory = builtNext.lastQuizCategory;
      if (builtNext.updatedUsedSpyIndices) nextMatch.usedSpyIndices = builtNext.updatedUsedSpyIndices;
      if (builtNext.lastStroopSignature) nextMatch.lastStroopSignature = builtNext.lastStroopSignature;
      if (builtNext.initialWordChain) {
        nextMatch.usedWords = [...builtNext.initialWordChain];
        nextMatch.wordChain = [...builtNext.initialWordChain];
      }
      return nextMatch;
    });
  } catch (err) {
    console.warn('Start next round transaction skipped:', err?.message || err);
  }
}

// ==================== هماهنگ‌سازی کامل رابط کاربری با فاز فعلی مسابقه ====================
function syncUIWithMatchPhase(forceTransition = false) {
  const match = state.match;
  if (!match.active) return;

  const challengeId = match.currentChallenge?.challengeId || '';
  const turnOrderStr = Array.isArray(match.turnOrder) ? match.turnOrder.join(',') : '';
  const signature = `${match.matchId}_${match.phase}_${match.round}_${match.turnCursor}_${match.turnSeq}_${challengeId}_${turnOrderStr}`;
  const isNewPhaseOrTurn = forceTransition || signature !== lastPhaseSignature;

  if (
    match.isOnline &&
    match.phase === 'playing' &&
    lastRoundEndsAtObserved > 0 &&
    Number(match.roundEndsAt) > lastRoundEndsAtObserved + 350
  ) {
    showBonusTimeEffect();
  }
  lastRoundEndsAtObserved = Number(match.roundEndsAt || 0);

  if (!isNewPhaseOrTurn) {
    if (match.phase === 'playing') {
      renderGameHUD();
      const wordsSig = `${match.wordLives}_${(match.wordChain || []).length}`;
      if (match.game === 'words' && wordsSig !== lastWordsStateSignature) {
        lastWordsStateSignature = wordsSig;
        renderActiveChallengeView();
      }
    }
    return;
  }

  lastPhaseSignature = signature;
  lastWordsStateSignature = `${match.wordLives}_${(match.wordChain || []).length}`;

  if (match.phase === 'starting') {
    cleanupAllMiniGames();
    stopBombTimer();
    hideRoundEndModal();
    stopVictoryConfetti();
    showScreen('game');
    renderGameHUD();
    preloadGameAssets(match.game);

    showStartCountdownOverlay({
      endsAt: match.countdownEndsAt,
      onComplete: () => {
        if (!state.match.active || state.match.phase !== 'starting') return;
        if (!state.match.isOnline || amIOnlineHost()) {
          startNextActiveRound({ isFirstRound: true });
        } else {
          setTimeout(() => {
            if (state.match.active && state.match.phase === 'starting') {
              startNextActiveRound({ isFirstRound: true });
            }
          }, 1400);
        }
      }
    });
    return;
  }

  if (match.phase === 'playing') {
    stopOverlayCountdown();
    hideStartCountdownOverlay();
    hideRoundEndModal();
    stopVictoryConfetti();
    showScreen('game');
    hideWordInlineAlert();

    renderGameHUD();
    renderActiveChallengeView();
    beginBombLoopForCurrentMatch();
    scheduleBotTurnIfNeeded();
    return;
  }

  if (match.phase === 'round_end') {
    cleanupAllMiniGames();
    activeAnswerKey = null;
    cancelBotTurn();
    stopBombTimer();
    hideStartCountdownOverlay();
    showScreen('game');
    renderGameHUD();
    sfx.boom();
    haptic('heavy');

    const roundAtEnd = match.round;
    showRoundEndModal({
      endsAt: match.countdownEndsAt,
      onComplete: () => {
        if (!state.match.active || state.match.phase !== 'round_end') return;
        if (!state.match.isOnline || amIOnlineHost()) {
          startNextActiveRound({ isFirstRound: false });
        } else {
          setTimeout(() => {
            if (
              state.match.active &&
              state.match.phase === 'round_end' &&
              state.match.round === roundAtEnd
            ) {
              startNextActiveRound({ isFirstRound: false });
            }
          }, 1400);
        }
      }
    });
    return;
  }

  if (match.phase === 'victory') {
    cleanupAllMiniGames();
    activeAnswerKey = null;
    cancelBotTurn();
    stopBombTimer();
    hideStartCountdownOverlay();
    hideRoundEndModal();

    const standings = match.victoryResults?.standings || [];
    const victorySig = `${match.matchId}_${standings.map((s) => `${s.id}:${s.rank}`).join('|')}`;
    if (victorySig && victorySig !== lastVictoryRecordedSignature) {
      lastVictoryRecordedSignature = victorySig;
      recordMatchResults({
        matchId: match.matchId,
        standings,
        game: match.game,
        isOnline: match.isOnline
      });
    }

    showVictoryScreen({
      endsAt: match.countdownEndsAt,
      onComplete: () => {
        handleReturnAfterVictory();
      }
    });
  }
}

// ==================== بازگشت به اتاق انتظار یا لابی پس از پایان بازی ====================
async function handleReturnAfterVictory() {
  cleanupAllMiniGames();
  activeAnswerKey = null;
  stopOverlayCountdown();
  stopVictoryConfetti();
  lastPhaseSignature = '';
  lastRoundEndsAtObserved = 0;

  if (state.match.isOnline) {
    resetMatchState();
    await returnOnlineRoomToWaiting();
    if (state.online.roomData) {
      showScreen('online_room');
      renderOnlineRoomView(state.online.roomData);
    } else {
      showScreen('lobby');
      refreshUserPreviousActiveRooms((rooms) => renderOpenRoomsList(rooms));
    }
  } else {
    resetMatchState();
    renderLocalPlayersSetup();
    showScreen('lobby');
  }
}

// ==================== شروع مسابقه در حالت تک‌گوشی و حالت آنلاین ====================
function startLocalMatchFlow(gameId, activePlayers) {
  cleanupAllMiniGames();
  activeAnswerKey = null;
  lastPhaseSignature = '';
  lastVictoryRecordedSignature = '';
  lastRoundEndsAtObserved = 0;

  const startingPayload = createStartingMatchPayload({
    game: gameId,
    rawPlayers: activePlayers,
    isOnline: false
  });

  applyMatchSnapshotToState(startingPayload);
  syncUIWithMatchPhase(true);
}

async function startOnlineMatchFlow() {
  const room = state.online.roomData;
  if (!room || String(room.hostUid) !== String(state.myUid)) {
    throw new Error('NOT_HOST');
  }

  const players = Array.isArray(room.players) ? room.players : [];
  if (players.length < 2) {
    showFeedbackToast('حداقل ۲ بازیکن لازم است', 'warning');
    return;
  }

  cleanupAllMiniGames();
  activeAnswerKey = null;
  lastPhaseSignature = '';
  lastVictoryRecordedSignature = '';
  lastRoundEndsAtObserved = 0;

  const startingPayload = createStartingMatchPayload({
    game: room.game || 'quiz',
    rawPlayers: players,
    isOnline: true
  });

  await startOnlineMatch(startingPayload);
}

// ==================== دریافت به‌روزرسانی‌های زنده اتاق آنلاین از Firestore ====================
function handleOnlineRoomUpdate(roomData) {
  if (!roomData) return;

  handleIncomingRoomReaction(roomData);

  if (roomData.status === 'playing' && roomData.match) {
    applyMatchSnapshotToState(roomData.match);
    syncUIWithMatchPhase(false);
    return;
  }

  if (state.match.active) {
    cleanupAllMiniGames();
    activeAnswerKey = null;
    clearMatchTimers();
    stopOverlayCountdown();
    hideStartCountdownOverlay();
    hideRoundEndModal();
    stopVictoryConfetti();
    resetMatchState();
    lastPhaseSignature = '';
    lastRoundEndsAtObserved = 0;
  }

  if (state.screen !== 'online_room') {
    showScreen('online_room');
  }
  renderOnlineRoomView(roomData);
}

function handleOnlineRoomRemoved(reason) {
  cleanupAllMiniGames();
  activeAnswerKey = null;
  clearMatchTimers();
  stopOverlayCountdown();
  hideStartCountdownOverlay();
  hideRoundEndModal();
  stopVictoryConfetti();
  resetMatchState();
  lastPhaseSignature = '';
  lastRoundEndsAtObserved = 0;

  showScreen('lobby');
  refreshUserPreviousActiveRooms((rooms) => renderOpenRoomsList(rooms));

  if (reason === 'kicked') {
    showFeedbackToast('میزبان شما را از اتاق خارج کرد', 'warning');
  } else {
    showFeedbackToast('اتاق بسته شد یا زمان آن به پایان رسید', 'info');
  }
}

// ==================== اتصال رویدادهای هر ۶ بازی و کنترل‌های مسابقه ====================
function bindAllGameplayEvents() {
  bindQuizEvents(async ({ matchId, challengeId, chosenIndex }) => {
    if (state.match.isOnline && !isMyOnlineTurn()) return;
    const actor = getCurrentTurnPlayer();
    const challenge = state.match.currentChallenge;
    if (!actor || !actor.alive || !challenge) return;
    if (state.match.matchId !== matchId || challenge.challengeId !== challengeId) return;

    const verdict = await verifyChallengeAnswer({
      challenge,
      payload: { chosenIndex }
    });

    if (
      !state.match.active ||
      state.match.phase !== 'playing' ||
      state.match.matchId !== matchId ||
      state.match.currentChallenge?.challengeId !== challengeId ||
      getCurrentTurnPlayer()?.id !== actor.id ||
      !getCurrentTurnPlayer()?.alive
    ) {
      return;
    }

    if (verdict.isCorrect) {
      sfx.success();
      haptic('success');
      await handleCorrectTurnMove({
        expectedMatchId: matchId,
        expectedChallengeId: challengeId,
        expectedActorId: actor.id
      });
    } else {
      sfx.error();
      haptic('error');
      renderQuizChallenge(challenge, {
        locked: true,
        selectedIndex: chosenIndex,
        revealCorrectIndex: verdict.reveal?.correctIndex ?? null
      });
      await handleEliminationMove({
        playerId: actor.id,
        expectedMatchId: matchId,
        expectedChallengeId: challengeId,
        requireActiveTurn: true,
        eliminationType: 'gameplay',
        reason: 'پاسخ اشتباه!',
        correctAnswer: verdict.correctAnswer
      });
    }
  });

  bindWordsEvents({
    onSuccess: async (cleanWord, meta = {}) => {
      if (state.match.isOnline && !isMyOnlineTurn()) return;
      const actor = getCurrentTurnPlayer();
      if (!actor || !actor.alive) return;
      await handleCorrectTurnMove({
        acceptedWord: cleanWord,
        expectedMatchId: meta.matchId || state.match.matchId,
        expectedChallengeId: meta.challengeId || state.match.currentChallenge?.challengeId,
        expectedActorId: actor.id
      });
    },
    onMistake: async ({ remainingLives, newRoundEndsAt, matchId, challengeId }) => {
      if (!state.match.isOnline || !isMyOnlineTurn()) return true;
      const expectedRound = state.match.round;
      const expectedCursor = state.match.turnCursor;
      const expectedSeq = state.match.turnSeq;
      try {
        const updated = await commitOnlineMatchTransaction((remoteMatch) => {
          if (
            !remoteMatch ||
            remoteMatch.phase !== 'playing' ||
            String(remoteMatch.matchId) !== String(matchId) ||
            String(remoteMatch.currentChallenge?.challengeId) !== String(challengeId) ||
            remoteMatch.round !== expectedRound ||
            remoteMatch.turnCursor !== expectedCursor ||
            Number(remoteMatch.turnSeq || 0) !== Number(expectedSeq || 0)
          ) {
            return null;
          }
          return {
            ...remoteMatch,
            wordLives: remainingLives,
            roundEndsAt: newRoundEndsAt
          };
        });
        return Boolean(updated);
      } catch (err) {
        showFeedbackToast('خطا در همگام‌سازی کسر جان کلمات', 'error');
        return false;
      }
    },
    onOutOfLives: async (reason, meta = {}) => {
      if (state.match.isOnline && !isMyOnlineTurn()) return;
      const actor = getCurrentTurnPlayer();
      if (!actor || !actor.alive) return;

      await handleEliminationMove({
        playerId: actor.id,
        expectedMatchId: meta.matchId || state.match.matchId,
        expectedChallengeId: meta.challengeId || state.match.currentChallenge?.challengeId,
        requireActiveTurn: true,
        eliminationType: 'gameplay',
        reason: reason || 'تمام ۳ جان تمام شد!',
        correctAnswer: ''
      });
    },
    onUseHint: async (playerId, meta = {}) => {
      if (!state.match.isOnline) return true;
      try {
        const updated = await commitOnlineMatchTransaction((remoteMatch) => {
          if (
            !remoteMatch ||
            remoteMatch.phase !== 'playing' ||
            String(remoteMatch.matchId) !== String(meta.matchId)
          ) {
            return null;
          }
          const nextPlayers = (remoteMatch.players || []).map((p) =>
            String(p.id) === String(playerId) ? { ...p, hintUsed: true } : p
          );
          return {
            ...remoteMatch,
            players: nextPlayers
          };
        });
        return Boolean(updated);
      } catch (err) {
        showFeedbackToast('خطا در ثبت استفاده از راهنما', 'error');
        return false;
      }
    }
  });

  bindMathEvents(async ({ matchId, challengeId, userAnswer }) => {
    if (state.match.isOnline && !isMyOnlineTurn()) return;
    const actor = getCurrentTurnPlayer();
    const challenge = state.match.currentChallenge;
    if (!actor || !actor.alive || !challenge) return;
    if (state.match.matchId !== matchId || challenge.challengeId !== challengeId) return;

    const verdict = await verifyChallengeAnswer({
      challenge,
      payload: { userAnswer }
    });

    if (
      !state.match.active ||
      state.match.phase !== 'playing' ||
      state.match.matchId !== matchId ||
      state.match.currentChallenge?.challengeId !== challengeId ||
      getCurrentTurnPlayer()?.id !== actor.id ||
      !getCurrentTurnPlayer()?.alive
    ) {
      return;
    }

    if (verdict.isCorrect) {
      sfx.success();
      haptic('success');
      await handleCorrectTurnMove({
        expectedMatchId: matchId,
        expectedChallengeId: challengeId,
        expectedActorId: actor.id
      });
    } else {
      sfx.error();
      haptic('error');
      await handleEliminationMove({
        playerId: actor.id,
        expectedMatchId: matchId,
        expectedChallengeId: challengeId,
        requireActiveTurn: true,
        eliminationType: 'gameplay',
        reason: 'پاسخ ریاضی اشتباه بود!',
        correctAnswer: verdict.correctAnswer
      });
    }
  });

  bindStroopEvents(async ({ matchId, challengeId, chosenColorId }) => {
    if (state.match.isOnline && !isMyOnlineTurn()) return;
    const actor = getCurrentTurnPlayer();
    const challenge = state.match.currentChallenge;
    if (!actor || !actor.alive || !challenge) return;
    if (state.match.matchId !== matchId || challenge.challengeId !== challengeId) return;

    const verdict = await verifyChallengeAnswer({
      challenge,
      payload: { chosenColorId }
    });

    if (
      !state.match.active ||
      state.match.phase !== 'playing' ||
      state.match.matchId !== matchId ||
      state.match.currentChallenge?.challengeId !== challengeId ||
      getCurrentTurnPlayer()?.id !== actor.id ||
      !getCurrentTurnPlayer()?.alive
    ) {
      return;
    }

    if (verdict.isCorrect) {
      sfx.success();
      haptic('success');
      await handleCorrectTurnMove({
        expectedMatchId: matchId,
        expectedChallengeId: challengeId,
        expectedActorId: actor.id
      });
    } else {
      sfx.error();
      haptic('error');
      await handleEliminationMove({
        playerId: actor.id,
        expectedMatchId: matchId,
        expectedChallengeId: challengeId,
        requireActiveTurn: true,
        eliminationType: 'gameplay',
        reason: 'رنگ اشتباه انتخاب شد!',
        correctAnswer: verdict.correctAnswer
      });
    }
  });

  bindSpyEvents(async ({ matchId, challengeId, chosenIndex }) => {
    if (state.match.isOnline && !isMyOnlineTurn()) return;
    const actor = getCurrentTurnPlayer();
    const challenge = state.match.currentChallenge;
    if (!actor || !actor.alive || !challenge) return;
    if (state.match.matchId !== matchId || challenge.challengeId !== challengeId) return;

    const verdict = await verifyChallengeAnswer({
      challenge,
      payload: { chosenIndex }
    });

    if (
      !state.match.active ||
      state.match.phase !== 'playing' ||
      state.match.matchId !== matchId ||
      state.match.currentChallenge?.challengeId !== challengeId ||
      getCurrentTurnPlayer()?.id !== actor.id ||
      !getCurrentTurnPlayer()?.alive
    ) {
      return;
    }

    if (verdict.isCorrect) {
      sfx.success();
      haptic('success');
      await handleCorrectTurnMove({
        expectedMatchId: matchId,
        expectedChallengeId: challengeId,
        expectedActorId: actor.id
      });
    } else {
      sfx.error();
      haptic('error');
      renderSpyChallenge(challenge, {
        locked: true,
        selectedIndex: chosenIndex,
        revealData: verdict.reveal || null
      });
      await handleEliminationMove({
        playerId: actor.id,
        expectedMatchId: matchId,
        expectedChallengeId: challengeId,
        requireActiveTurn: true,
        eliminationType: 'gameplay',
        reason: 'جاسوس را اشتباه حدس زدید!',
        correctAnswer: verdict.correctAnswer
      });
    }
  });

  bindPatternEvents(async ({ matchId, challengeId, isCorrect, submittedSequence }) => {
    if (state.match.isOnline && !isMyOnlineTurn()) return;
    const actor = getCurrentTurnPlayer();
    const challenge = state.match.currentChallenge;
    if (!actor || !actor.alive || !challenge) return;
    if (state.match.matchId !== matchId || challenge.challengeId !== challengeId) return;

    const verdict = await verifyChallengeAnswer({
      challenge,
      payload: { submittedSequence },
      botDecision: { isCorrect }
    });

    if (
      !state.match.active ||
      state.match.phase !== 'playing' ||
      state.match.matchId !== matchId ||
      state.match.currentChallenge?.challengeId !== challengeId ||
      getCurrentTurnPlayer()?.id !== actor.id ||
      !getCurrentTurnPlayer()?.alive
    ) {
      return;
    }

    if (verdict.isCorrect) {
      await handleCorrectTurnMove({
        expectedMatchId: matchId,
        expectedChallengeId: challengeId,
        expectedActorId: actor.id
      });
    } else {
      await handleEliminationMove({
        playerId: actor.id,
        expectedMatchId: matchId,
        expectedChallengeId: challengeId,
        requireActiveTurn: true,
        eliminationType: 'gameplay',
        reason: 'ترتیب الگو اشتباه بود!',
        correctAnswer: verdict.correctAnswer
      });
    }
  });

  document.getElementById('reactions-bar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-reaction]');
    if (!btn) return;
    sendLiveReaction(btn.dataset.reaction);
  });

  bindGameViewEvents({
    onPassBomb: async () => {
      if (!state.match.active || state.match.phase !== 'playing') return;
      if (state.match.isOnline && !isMyOnlineTurn()) return;
      const current = getCurrentTurnPlayer();
      if (!current || current.passUsed || getAlivePlayers().length <= 1) return;

      await handleCorrectTurnMove({ isPass: true });
    },
    onQuitGame: () => {
      openConfirmModal({
        icon: '🚪',
        title: 'خروج از بازی',
        desc: state.match.isOnline
          ? 'با خروج از بازی، از دور رقابت این دست حذف می‌شوید و بازی بقیه ادامه می‌یابد.'
          : 'مسابقه فعلی متوقف می‌شود.',
        onConfirm: async () => {
          cleanupAllMiniGames();
          activeAnswerKey = null;
          clearMatchTimers();
          stopOverlayCountdown();
          hideStartCountdownOverlay();
          hideRoundEndModal();
          stopVictoryConfetti();
          resetMatchState();
          lastPhaseSignature = '';
          lastRoundEndsAtObserved = 0;

          if (state.online.roomCode) {
            try {
              await leaveOnlineRoom();
            } catch (err) {
              showFeedbackToast('خطا در اطلاع خروج به سرور', 'error');
            }
          }
          showScreen('lobby');
          refreshUserPreviousActiveRooms((rooms) => renderOpenRoomsList(rooms));
        }
      });
    },
    onReturnFromVictory: () => {
      handleReturnAfterVictory();
    },
    onResetScoresFromVictory: () => {
      openConfirmModal({
        icon: '🔄',
        title: 'ریست امتیازات',
        desc: 'امتیاز همه بازیکنان صفر می‌شود.',
        onConfirm: async () => {
          try {
            if (state.match.isOnline) {
              await resetOnlineRoomScores();
            } else {
              resetLocalSessionScores();
              renderLocalPlayersSetup();
            }
            if (state.match.victoryResults?.standings) {
              state.match.victoryResults.standings.forEach((s) => {
                s.sessionScore = 0;
              });
              showVictoryScreen({ endsAt: state.match.countdownEndsAt });
            }
            showFeedbackToast('امتیازات صفر شد', 'info');
          } catch (err) {
            showFeedbackToast('خطا در ریست امتیازات', 'error');
          }
        }
      });
    }
  });
}

function handleTelegramBackNavigation() {
  if (isAnyModalOpen()) {
    closeAllModals();
    return;
  }

  if (state.screen === 'game' || state.screen === 'victory') {
    document.getElementById('quit-game-btn')?.click();
    return;
  }

  if (state.screen === 'online_room') {
    document.getElementById('room-leave-btn')?.click();
  }
}

function showJoinErrorToast(err) {
  const code = String(err?.message || err?.code || '');
  const msgMap = {
    ROOM_NOT_FOUND: 'اتاقی با این کد پیدا نشد!',
    ROOM_EXPIRED: 'این اتاق به دلیل عدم فعالیت بیش از ۳۰ دقیقه بسته شده است',
    ROOM_ALREADY_STARTED: 'بازی این اتاق قبلاً شروع شده است!',
    ROOM_FULL: 'ظرفیت اتاق تکمیل است!',
    INVALID_CODE: 'کد اتاق معتبر نیست (۴ تا ۸ کاراکتر انگلیسی/عدد)',
    OPERATION_IN_PROGRESS: 'درخواست قبلی در حال انجام است؛ چند لحظه صبر کنید',
    FIREBASE_NOT_READY: 'اتصال آنلاین برقرار نشد؛ لطفاً اینترنت را بررسی کرده و دوباره تلاش کنید'
  };
  showFeedbackToast(msgMap[code] || `خطا در ورود به اتاق (${code})`, 'error');
}

async function bootstrapApp() {
  window.__ARENA_BOOTED__ = true;

  try {
    initTelegram();
    setupTelegramBackButton(handleTelegramBackNavigation);
    syncSoundButtons();
    loadLocalLeaderboard();
    updateLobbyScoreBadge();

    syncOnlineProfileInputs();
    setLobbyPlayMode('online');
    setLobbySelectedGame('quiz');
    renderLocalPlayersSetup();

    document.getElementById('lobby-sound-btn')?.addEventListener('click', toggleSound);
    document.getElementById('game-sound-btn')?.addEventListener('click', toggleSound);

    bindModalEvents();
    bindAllGameplayEvents();

    setRoomCallbacks({
      onRoomUpdate: handleOnlineRoomUpdate,
      onRoomRemoved: handleOnlineRoomRemoved
    });

    bindRoomViewEvents({
      onStartOnlineMatch: startOnlineMatchFlow,
      onConfirm: openConfirmModal
    });

    bindLobbyEvents({
      onCreateRoom: async (gameType) => {
        try {
          await createOnlineRoom(gameType);
          showScreen('online_room');
          if (state.online.roomData) {
            renderOnlineRoomView(state.online.roomData);
          }
        } catch (err) {
          const code = String(err?.message || '');
          if (code !== 'OPERATION_IN_PROGRESS') {
            showFeedbackToast('خطا در ساخت اتاق آنلاین؛ دوباره تلاش کنید', 'error');
          }
        }
      },
      onJoinRoom: async (code) => {
        try {
          await joinOnlineRoom(code);
          showScreen('online_room');
          if (state.online.roomData) {
            renderOnlineRoomView(state.online.roomData);
          }
        } catch (err) {
          const codeErr = String(err?.message || '');
          if (['ROOM_NOT_FOUND', 'ROOM_EXPIRED', 'ROOM_ALREADY_STARTED'].includes(codeErr)) {
            removeUserVisitedRoom(code);
            refreshUserPreviousActiveRooms((rooms) => renderOpenRoomsList(rooms));
          }
          showJoinErrorToast(err);
        }
      },
      onStartLocalGame: (gameId, activePlayers) => {
        startLocalMatchFlow(gameId, activePlayers);
      }
    });

    const payload = parseStartPayload();
    if (payload?.type === 'invite') {
      state.inviterInfo = payload;
      const banner = document.getElementById('referral-banner');
      const nameEl = document.getElementById('referral-inviter-name');
      if (nameEl) nameEl.textContent = payload.inviterName || 'دوست';
      if (banner) banner.classList.remove('hidden');
    }
  } catch (bootErr) {
    console.error('Bootstrap UI error:', bootErr);
  } finally {
    showScreen('lobby');
    hideSplashScreen();
  }

  try {
    const fbOk = await initFirebase();
    if (!fbOk) return;

    const payload = parseStartPayload();

    if (payload?.type === 'room' && payload.roomCode) {
      showFeedbackToast(`در حال ورود به اتاق ${payload.roomCode}...`, 'info');
      try {
        await joinOnlineRoom(payload.roomCode);
        showScreen('online_room');
        if (state.online.roomData) {
          renderOnlineRoomView(state.online.roomData);
        }
        showFeedbackToast(`وارد اتاق ${payload.roomCode} شدید!`, 'success');
        return;
      } catch (err) {
        removeUserVisitedRoom(payload.roomCode);
        showJoinErrorToast(err);
      }
    }

    const activeSessionCode = getActiveSessionRoomCode();
    if (activeSessionCode) {
      try {
        await joinOnlineRoom(activeSessionCode, { isAutoResume: true });
        if (state.online.roomData) {
          handleOnlineRoomUpdate(state.online.roomData);
        }
        return;
      } catch (e) {
        removeUserVisitedRoom(activeSessionCode);
      }
    }

    await refreshUserPreviousActiveRooms((rooms) => {
      renderOpenRoomsList(rooms);
    });
  } catch (fbErr) {
    console.error('Firebase bootstrap flow error:', fbErr);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrapApp);
} else {
  bootstrapApp();
}