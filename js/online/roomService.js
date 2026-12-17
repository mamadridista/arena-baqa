// ==================== مدیریت اتمیک اتاق آنلاین، Presence مستقل در زیرکالکشن و انتقال قطعی میزبانی ====================
import {
  AVATARS,
  BOT_NAMES,
  MAX_PLAYERS,
  HEARTBEAT_INTERVAL_MS,
  HOST_OFFLINE_GRACE_MS,
  GHOST_CLEANUP_MS,
  STALE_ROOM_MS
} from '../config.js';
import { state, saveProfileToStorage } from '../state.js';
import {
  initFirebase,
  getRoomDocRef,
  getRoomPresenceCollectionRef,
  getRoomPresenceDocRef,
  setDoc,
  deleteDoc,
  onSnapshot,
  runTransaction as firestoreTransaction,
  updateDoc,
  withTimeout,
  isNetworkError,
  triggerControlledReconnect,
  serverTimestamp,
  reportListenerError,
  setOnReconnectRecoveryHandler
} from './firebase.js';
import { getSyncedNow } from '../core/timer.js';
import { resolveEliminationPayload } from '../core/RoundManager.js';

const USER_VISITED_ROOMS_KEY = 'arena_baqa_user_rooms_v1';
const ACTIVE_SESSION_ROOM_KEY = 'arena_baqa_active_room_v1';

let roomUpdateCallback = null;
let roomRemovedCallback = null;
let heartbeatInFlight = false;
let hostMigrationInFlight = false;
let ghostCleanupInFlight = false;
let presenceGraceUntil = 0;
let lastKeepAliveAt = 0;

// همه‌ی تراکنش‌ها timeout دارند
const runTransaction = (db, fn) =>
  withTimeout(firestoreTransaction(db, fn), 12000).catch((e) => {
    if (isNetworkError(e)) triggerControlledReconnect('transaction');
    throw e;
  });

export function setRoomCallbacks({ onRoomUpdate, onRoomRemoved } = {}) {
  roomUpdateCallback = typeof onRoomUpdate === 'function' ? onRoomUpdate : null;
  roomRemovedCallback = typeof onRoomRemoved === 'function' ? onRoomRemoved : null;
}

// ==================== مدیریت سشن فعال و تاریخچه اتاق‌های خود کاربر ====================
export function getActiveSessionRoomCode() {
  try {
    return String(localStorage.getItem(ACTIVE_SESSION_ROOM_KEY) || '').trim().toUpperCase();
  } catch (e) {
    return '';
  }
}

function setActiveSessionRoomCode(code) {
  try {
    const clean = String(code || '').trim().toUpperCase();
    if (clean) localStorage.setItem(ACTIVE_SESSION_ROOM_KEY, clean);
    else localStorage.removeItem(ACTIVE_SESSION_ROOM_KEY);
  } catch (e) {}
}

export function getUserVisitedRoomCodes() {
  try {
    const raw = localStorage.getItem(USER_VISITED_ROOMS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map((c) => String(c).toUpperCase()) : [];
  } catch (e) {
    return [];
  }
}

function recordUserVisitedRoom(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return;
  try {
    const list = getUserVisitedRoomCodes().filter((c) => c !== clean);
    list.unshift(clean);
    localStorage.setItem(USER_VISITED_ROOMS_KEY, JSON.stringify(list.slice(0, 6)));
  } catch (e) {}
}

export function removeUserVisitedRoom(code) {
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return;
  try {
    const list = getUserVisitedRoomCodes().filter((c) => c !== clean);
    localStorage.setItem(USER_VISITED_ROOMS_KEY, JSON.stringify(list));
  } catch (e) {}
  if (getActiveSessionRoomCode() === clean) {
    setActiveSessionRoomCode('');
  }
}

// اعتبارسنجی دقیق کد اتاق
export function normalizeAndValidateRoomCode(rawCode) {
  const clean = String(rawCode || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,8}$/.test(clean)) {
    throw new Error('INVALID_CODE');
  }
  return clean;
}

export function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function isRoomStale(roomData, now = getSyncedNow()) {
  if (!roomData) return true;
  const lastActivity = Number(roomData.lastActivityMs || roomData.createdAtMs || 0);
  return lastActivity > 0 && now - lastActivity > STALE_ROOM_MS;
}

// محاسبه آخرین زمان مشاهده شدن یک عضو با ترکیب زیرکالکشن مستقل presence و داده عضویت
export function getMemberLastSeenMs(member, fallbackNow = getSyncedNow()) {
  if (!member) return 0;
  if (member.isBot) return fallbackNow;
  const pEntry = state.online.presenceMap?.[String(member.uid)];
  const pTime = Number(pEntry?.lastSeenMs || 0);
  const mTime = Number(member.joinedAtMs || 0);
  return Math.max(pTime, mTime);
}

// ==================== انتخاب قطعی (Deterministic) میزبان جدید ====================
// ترتیب انتخاب: ابتدا بازیکنان انسانی آنلاین (بر اساس ترتیب پیوستن joinedAtMs و سپس uid یکتا)
export function selectDeterministicNextHost(players, excludeUid, now = getSyncedNow()) {
  const humans = (players || [])
    .filter((p) => !p.isBot && String(p.uid) !== String(excludeUid))
    .sort((a, b) => {
      const joinDiff = Number(a.joinedAtMs || 0) - Number(b.joinedAtMs || 0);
      if (joinDiff !== 0) return joinDiff;
      return String(a.uid).localeCompare(String(b.uid));
    });

  if (humans.length === 0) return null;

  const onlineHumans = humans.filter((p) => {
    const seen = getMemberLastSeenMs(p, now);
    return seen > 0 && now - seen < HOST_OFFLINE_GRACE_MS;
  });

  return onlineHumans[0] || humans[0];
}

// انتقال اتمیک میزبانی همراه با افزایش hostEpoch برای ابطال درخواست‌های قدیمی میزبان قبلی
async function checkAndMigrateOfflineHost(roomCode, roomData) {
  if (hostMigrationInFlight) return;
  if (state.connection.status !== 'connected') return;
  if (!state.online.presenceSynced || Date.now() < presenceGraceUntil) return;
  if (!roomData || !Array.isArray(roomData.players)) return;
  if (String(roomData.hostUid) === String(state.myUid)) return;

  const hostPlayer = roomData.players.find((p) => String(p.uid) === String(roomData.hostUid));
  if (!hostPlayer) return;

  const now = getSyncedNow();
  const hostLastSeen = getMemberLastSeenMs(hostPlayer, 0);
  if (!hostLastSeen || now - hostLastSeen < HOST_OFFLINE_GRACE_MS) return;

  const candidate = selectDeterministicNextHost(roomData.players, roomData.hostUid, now);
  if (!candidate || String(candidate.uid) !== String(state.myUid)) return;

  hostMigrationInFlight = true;
  try {
    const roomRef = getRoomDocRef(roomCode);
    const currentEpoch = Number(roomData.hostEpoch || 1);

    await runTransaction(state.fb.db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) return;
      const latest = snap.data();

      if (Number(latest.hostEpoch || 1) !== currentEpoch) return;
      if (String(latest.hostUid) === String(state.myUid)) return;

      const freshNow = getSyncedNow();
      const updatedPlayers = (latest.players || []).map((p) => ({
        ...p,
        isHost: String(p.uid) === String(state.myUid),
        isReady: String(p.uid) === String(state.myUid) ? true : Boolean(p.isReady)
      }));

      tx.update(roomRef, {
        hostUid: state.myUid,
        hostName: state.myName,
        hostEpoch: currentEpoch + 1,
        players: updatedPlayers,
        lastActivityMs: freshNow,
        roomNotice: {
          text: `👑 میزبانی به ${state.myName} منتقل شد`,
          at: freshNow
        },
        updatedAt: serverTimestamp()
      });
    });
  } catch (e) {
    console.warn('Host migration skipped:', e?.message || e);
  } finally {
    hostMigrationInFlight = false;
  }
}

// پاکسازی اعضای شبح (کسانی که بیش از ۴۵ ثانیه در اتاق انتظار آفلاین مانده‌اند تا ظرفیت اتاق اشغال نشود)
async function cleanupGhostMembersIfHost(roomCode, roomData) {
  if (ghostCleanupInFlight) return;
  if (state.connection.status !== 'connected') return;
  if (!state.online.presenceSynced || Date.now() < presenceGraceUntil) return;
  if (!roomData || roomData.status !== 'waiting') return;
  if (String(roomData.hostUid) !== String(state.myUid)) return;

  const now = getSyncedNow();
  const players = Array.isArray(roomData.players) ? roomData.players : [];
  const ghosts = players.filter((p) => {
    if (p.isBot || String(p.uid) === String(state.myUid)) return false;
    const seen = getMemberLastSeenMs(p, 0);
    return seen > 0 && now - seen > GHOST_CLEANUP_MS;
  });

  if (ghosts.length === 0) return;

  const ghostUids = new Set(ghosts.map((g) => String(g.uid)));
  ghostCleanupInFlight = true;
  try {
    const roomRef = getRoomDocRef(roomCode);
    await runTransaction(state.fb.db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) return;
      const latest = snap.data();
      if (latest.status !== 'waiting' || String(latest.hostUid) !== String(state.myUid)) return;

      const filtered = (latest.players || []).filter((p) => !ghostUids.has(String(p.uid)));
      if (filtered.length === (latest.players || []).length) return;

      tx.update(roomRef, {
        players: filtered,
        lastActivityMs: getSyncedNow(),
        updatedAt: serverTimestamp()
      });
    });
  } catch (e) {
  } finally {
    ghostCleanupInFlight = false;
  }
}

// ==================== مدیریت Presence مستقل در زیرکالکشن rooms/{code}/presence/{uid} ====================
export async function sendImmediatePresencePulse(roomCode, status = 'online') {
  const cleanCode = String(roomCode || state.online.roomCode || '').trim().toUpperCase();
  if (!cleanCode || !state.fb.db || !state.myUid) return false;
  if (heartbeatInFlight) return false;

  heartbeatInFlight = true;
  try {
    const presRef = getRoomPresenceDocRef(cleanCode, state.myUid);
    const now = getSyncedNow();
    await withTimeout(setDoc(
      presRef,
      {
        uid: state.myUid,
        name: state.myName || 'بازیکن',
        avatar: state.myAvatar || '🦁',
        status,
        lastSeenMs: now,
        updatedAt: serverTimestamp()
      },
      { merge: true }
    ));
    return true;
  } catch (err) {
    reportListenerError('presence_pulse', err);
    return false;
  } finally {
    heartbeatInFlight = false;
  }
}

export function stopRoomHeartbeat() {
  if (state.timers.heartbeatInterval) {
    clearInterval(state.timers.heartbeatInterval);
    state.timers.heartbeatInterval = null;
  }
}

export function startRoomHeartbeat(roomCode) {
  stopRoomHeartbeat();
  if (!roomCode) return;

  // ارسال اولین پالس بلافاصله پس از ورود یا بازیابی اتصال
  sendImmediatePresencePulse(roomCode, 'online');

  state.timers.heartbeatInterval = setInterval(() => {
    if (!state.online.roomCode || state.online.roomCode !== roomCode) {
      stopRoomHeartbeat();
      return;
    }
    const visibilityStatus = document.visibilityState === 'hidden' ? 'background' : 'online';
    sendImmediatePresencePulse(roomCode, visibilityStatus);

    if (
      state.online.isHost &&
      state.connection.status === 'connected' &&
      Date.now() - lastKeepAliveAt > 5 * 60 * 1000
    ) {
      lastKeepAliveAt = Date.now();
      updateDoc(getRoomDocRef(roomCode), { lastActivityMs: getSyncedNow() }).catch(() => {});
    }
  }, HEARTBEAT_INTERVAL_MS);
}

// ==================== اشتراک زنده روی سند اتاق و زیرکالکشن Presence ====================
export function unsubscribeCurrentRoom() {
  stopRoomHeartbeat();
  state.online.roomGeneration += 1; // ابطال فوری تمام Callbackهای اتاق قبلی

  if (state.online.unsubRoom) {
    state.online.unsubRoom();
    state.online.unsubRoom = null;
  }
  if (state.online.unsubPresence) {
    state.online.unsubPresence();
    state.online.unsubPresence = null;
  }

  state.online.roomCode = null;
  state.online.roomData = null;
  state.online.presenceMap = {};
  state.online.presenceSynced = false;
  state.online.isHost = false;
}

export function subscribeToRoom(roomCode) {
  unsubscribeCurrentRoom();
  const cleanCode = String(roomCode || '').trim().toUpperCase();
  if (!cleanCode || !state.fb.db) return;

  const generation = state.online.roomGeneration;
  state.online.roomCode = cleanCode;
  presenceGraceUntil = Date.now() + 15000;

  const roomRef = getRoomDocRef(cleanCode);
  const presColRef = getRoomPresenceCollectionRef(cleanCode);

  // ۱. لیسنر زیرکالکشن مستقل Presence
  state.online.unsubPresence = onSnapshot(
    presColRef,
    { includeMetadataChanges: true },
    (snapshot) => {
      if (generation !== state.online.roomGeneration) return;
      state.online.presenceSynced = !snapshot.metadata.fromCache;
      const nextMap = {};
      snapshot.forEach((docSnap) => {
        nextMap[docSnap.id] = docSnap.data();
      });
      state.online.presenceMap = nextMap;

      if (state.online.roomData) {
        checkAndMigrateOfflineHost(cleanCode, state.online.roomData);
        cleanupGhostMembersIfHost(cleanCode, state.online.roomData);
        if (roomUpdateCallback) {
          roomUpdateCallback(state.online.roomData);
        }
      }
    },
    (err) => {
      if (generation !== state.online.roomGeneration) return;
      reportListenerError('presence_sub', err);
    }
  );

  // ۲. لیسنر سند اصلی اتاق
  state.online.unsubRoom = onSnapshot(
    roomRef,
    (snap) => {
      if (generation !== state.online.roomGeneration) return;

      if (!snap.exists()) {
        if (snap.metadata?.fromCache) {
          return;
        }
        removeUserVisitedRoom(cleanCode);
        unsubscribeCurrentRoom();
        if (roomRemovedCallback) roomRemovedCallback('deleted');
        return;
      }

      const data = snap.data();
      const players = Array.isArray(data.players) ? data.players : [];
      const amIMember = players.some((p) => String(p.uid) === String(state.myUid));

      if (!amIMember) {
        if (snap.metadata?.fromCache) {
          return;
        }
        removeUserVisitedRoom(cleanCode);
        unsubscribeCurrentRoom();
        if (roomRemovedCallback) roomRemovedCallback('kicked');
        return;
      }

      setActiveSessionRoomCode(cleanCode);
      recordUserVisitedRoom(cleanCode);

      state.online.roomData = { code: cleanCode, ...data };
      state.online.isHost = String(data.hostUid) === String(state.myUid);

      checkAndMigrateOfflineHost(cleanCode, data);
      cleanupGhostMembersIfHost(cleanCode, data);

      if (roomUpdateCallback) {
        roomUpdateCallback(state.online.roomData);
      }
    },
    (err) => {
      if (generation !== state.online.roomGeneration) return;
      reportListenerError('room_sub', err);
    }
  );

  startRoomHeartbeat(cleanCode);
}

// بازیابی وضعیت واقعی اتاق از سرور پس از Reconnect
setOnReconnectRecoveryHandler(async () => {
  const activeCode = state.online.roomCode || getActiveSessionRoomCode();
  if (!activeCode || !state.fb.db) return;

  try {
    await joinOnlineRoom(activeCode, { isAutoResume: true });
  } catch (e) {
    const fatal = ['ROOM_NOT_FOUND', 'ROOM_EXPIRED', 'NOT_MEMBER', 'INVALID_CODE'];
    if (!fatal.includes(e?.message)) {
      if (isNetworkError(e)) triggerControlledReconnect('resume');
      return; // نشست را نگه دار
    }
    removeUserVisitedRoom(activeCode);
    unsubscribeCurrentRoom();
    if (roomRemovedCallback) roomRemovedCallback(e.message === 'NOT_MEMBER' ? 'kicked' : 'deleted');
  }
});

// ==================== اطمینان از آمادگی کامل اتصال قبل از هر عملیات ====================
async function ensureFirebaseConnected() {
  if (state.connection.status === 'connected' && state.fb.db && state.myUid) {
    return true;
  }
  const ok = await initFirebase();
  if (!ok || !state.fb.db || !state.myUid) {
    throw new Error('FIREBASE_NOT_READY');
  }
  return true;
}

// ==================== ساخت اتمیک اتاق با runTransaction (جلوگیری کامل از برخورد و بازنویسی) ====================
export async function createOnlineRoom(gameType = 'quiz') {
  if (state.online.inFlightOps.creating) {
    throw new Error('OPERATION_IN_PROGRESS');
  }

  state.online.inFlightOps.creating = true;
  try {
    await ensureFirebaseConnected();

    // اگر کاربر در اتاق قبلی عضو است، ابتدا به‌طور تمیز از آن خارج شود
    if (state.online.roomCode) {
      await leaveOnlineRoom();
    }

    const maxAttempts = 6;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const code = generateRoomCode();
      const roomRef = getRoomDocRef(code);
      const now = getSyncedNow();

      const hostPlayer = {
        id: state.myUid,
        uid: state.myUid,
        name: state.myName || 'میزبان',
        avatar: state.myAvatar || '🦁',
        isBot: false,
        isHost: true,
        isReady: true,
        sessionScore: 0,
        joinedAtMs: now
      };

      const payload = {
        code,
        game: gameType || 'quiz',
        status: 'waiting',
        hostUid: state.myUid,
        hostName: hostPlayer.name,
        hostEpoch: 1,
        maxPlayers: MAX_PLAYERS,
        players: [hostPlayer],
        match: null,
        lastReaction: null,
        roomNotice: {
          text: `✨ اتاق با میزبانی ${hostPlayer.name} ساخته شد`,
          at: now
        },
        createdAtMs: now,
        lastActivityMs: now,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      };

      const created = await runTransaction(state.fb.db, async (tx) => {
        const existingSnap = await tx.get(roomRef);
        if (existingSnap.exists() && !isRoomStale(existingSnap.data(), now)) {
          return false; // کد اشغال است؛ حلقه کد جدید امتحان می‌کند
        }
        tx.set(roomRef, payload);
        return true;
      });

      if (created) {
        state.online.roomData = payload;
        state.online.isHost = true;
        setActiveSessionRoomCode(code);
        recordUserVisitedRoom(code);
        subscribeToRoom(code);
        return payload;
      }
    }

    throw new Error('ROOM_CODE_COLLISION_LIMIT');
  } finally {
    state.online.inFlightOps.creating = false;
  }
}

// ==================== ورود اتمیک به اتاق با runTransaction و حفاظت کامل در برابر خطا ====================
export async function joinOnlineRoom(rawRoomCode, { isAutoResume = false } = {}) {
  if (state.online.inFlightOps.joining) {
    throw new Error('OPERATION_IN_PROGRESS');
  }

  state.online.inFlightOps.joining = true;
  try {
    const cleanCode = normalizeAndValidateRoomCode(rawRoomCode);
    await ensureFirebaseConnected();

    // اگر کاربر الان در اتاق دیگری است، قبل از ورود به اتاق جدید از قبلی خارج شود
    if (state.online.roomCode && state.online.roomCode !== cleanCode) {
      await leaveOnlineRoom();
    }

    const roomRef = getRoomDocRef(cleanCode);
    const now = getSyncedNow();

    const joinedRoom = await runTransaction(state.fb.db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) {
        throw new Error('ROOM_NOT_FOUND');
      }

      const data = snap.data();

      if (isRoomStale(data, now)) {
        tx.delete(roomRef);
        return { expired: true };
      }

      const players = Array.isArray(data.players) ? [...data.players] : [];
      const existingIdx = players.findIndex((p) => String(p.uid) === String(state.myUid));

      // کاربر قبلاً عضو این اتاق بوده (بازیابی نشست یا بازگشت به اتاق)
      if (existingIdx !== -1) {
        players[existingIdx] = {
          ...players[existingIdx],
          name: state.myName || players[existingIdx].name,
          avatar: state.myAvatar || players[existingIdx].avatar
        };
        tx.update(roomRef, {
          players,
          lastActivityMs: now,
          updatedAt: serverTimestamp()
        });
        return { code: cleanCode, ...data, players };
      }

      if (isAutoResume) {
        throw new Error('NOT_MEMBER');
      }

      if (data.status === 'playing') {
        throw new Error('ROOM_ALREADY_STARTED');
      }

      if (players.length >= Number(data.maxPlayers || MAX_PLAYERS)) {
        throw new Error('ROOM_FULL');
      }

      const joinerName = state.myName || 'بازیکن';
      const newMember = {
        id: state.myUid,
        uid: state.myUid,
        name: joinerName,
        avatar: state.myAvatar || '🦁',
        isBot: false,
        isHost: false,
        isReady: false,
        sessionScore: 0,
        joinedAtMs: now
      };

      players.push(newMember);
      tx.update(roomRef, {
        players,
        lastActivityMs: now,
        roomNotice: {
          text: `👋 ${joinerName} وارد اتاق شد`,
          at: now
        },
        updatedAt: serverTimestamp()
      });
      return { code: cleanCode, ...data, players };
    });

    if (joinedRoom.expired) throw new Error('ROOM_EXPIRED');

    state.online.roomData = joinedRoom;
    state.online.isHost = String(joinedRoom.hostUid) === String(state.myUid);
    setActiveSessionRoomCode(cleanCode);
    recordUserVisitedRoom(cleanCode);
    subscribeToRoom(cleanCode);
    return joinedRoom;
  } finally {
    state.online.inFlightOps.joining = false;
  }
}

// ==================== تغییر وضعیت آماده‌باش بازیکن ====================
export async function togglePlayerReadyInRoom() {
  const code = state.online.roomCode;
  if (!code || !state.fb.db) throw new Error('NO_ACTIVE_ROOM');
  if (state.online.inFlightOps.togglingReady) return;

  state.online.inFlightOps.togglingReady = true;
  try {
    const roomRef = getRoomDocRef(code);
    await runTransaction(state.fb.db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) throw new Error('ROOM_NOT_FOUND');
      const data = snap.data();
      if (data.status !== 'waiting') throw new Error('ROOM_ALREADY_STARTED');

      const now = getSyncedNow();
      let found = false;
      const players = (data.players || []).map((p) => {
        if (String(p.uid) !== String(state.myUid)) return p;
        found = true;
        return { ...p, isReady: !p.isReady };
      });

      if (!found) throw new Error('NOT_MEMBER');

      tx.update(roomRef, {
        players,
        lastActivityMs: now,
        updatedAt: serverTimestamp()
      });
    });
  } finally {
    state.online.inFlightOps.togglingReady = false;
  }
}

// ==================== ویرایش نام و آواتار داخل اتاق ====================
export async function updateMyProfileInRoom({ name, avatar } = {}) {
  const cleanName = String(name ?? state.myName).trim().slice(0, 16) || 'بازیکن';
  const cleanAvatar = avatar || state.myAvatar || '🦁';

  state.myName = cleanName;
  state.myAvatar = cleanAvatar;
  saveProfileToStorage();

  const code = state.online.roomCode;
  if (!code || !state.fb.db) return;

  const roomRef = getRoomDocRef(code);
  await runTransaction(state.fb.db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) return;
    const data = snap.data();
    const now = getSyncedNow();
    const players = (data.players || []).map((p) => {
      if (String(p.uid) !== String(state.myUid)) return p;
      return { ...p, name: cleanName, avatar: cleanAvatar };
    });

    const updates = { players, lastActivityMs: now, updatedAt: serverTimestamp() };
    if (String(data.hostUid) === String(state.myUid)) {
      updates.hostName = cleanName;
    }
    tx.update(roomRef, updates);
  });

  sendImmediatePresencePulse(code, 'online');
}

// ==================== خروج عمدی و تمیز از اتاق (پاکسازی سند Presence + انتقال قطعی میزبانی + عدم باقی ماندن Ghost) ====================
export async function leaveOnlineRoom() {
  const code = state.online.roomCode;
  const myUid = state.myUid;
  const myName = state.myName || 'بازیکن';

  if (!code) {
    setActiveSessionRoomCode('');
    unsubscribeCurrentRoom();
    return;
  }

  state.online.inFlightOps.leaving = true;
  try {
    if (state.fb.db) {
      const roomRef = getRoomDocRef(code);
      const presRef = getRoomPresenceDocRef(code, myUid);

      await runTransaction(state.fb.db, async (tx) => {
        const snap = await tx.get(roomRef);
        if (!snap.exists()) return;

        const data = snap.data();
        const remaining = (data.players || []).filter((p) => String(p.uid) !== String(myUid));
        const remainingHumans = remaining.filter((p) => !p.isBot);

        // پاکسازی سند Presence کاربر خارج‌شده
        tx.delete(presRef);

        if (remainingHumans.length === 0) {
          tx.delete(roomRef);
          return;
        }

        const wasHost = String(data.hostUid) === String(myUid);
        const nextHost = wasHost
          ? selectDeterministicNextHost(remaining, myUid) || remainingHumans[0]
          : remaining.find((p) => String(p.uid) === String(data.hostUid)) || remainingHumans[0];

        const updatedPlayers = remaining.map((p) => ({
          ...p,
          isHost: String(p.uid) === String(nextHost.uid),
          isReady: String(p.uid) === String(nextHost.uid) ? true : Boolean(p.isReady)
        }));

        let updatedMatch = data.match || null;
        const now = getSyncedNow();

        if (data.status === 'playing' && updatedMatch && Array.isArray(updatedMatch.players)) {
          const meInMatch = updatedMatch.players.find(
            (mp) => String(mp.uid || mp.id) === String(myUid)
          );
          if (meInMatch && meInMatch.alive && updatedMatch.phase !== 'victory') {
            const resolved = resolveEliminationPayload(updatedMatch, {
              playerId: meInMatch.id,
              reason: `${myName} از بازی خارج شد!`,
              correctAnswer: updatedMatch.currentChallenge?.correctAnswer || ''
            });
            updatedMatch = resolved.match;
          }
        }

        const noticeText = wasHost
          ? `🚪 ${myName} خارج شد • 👑 ${nextHost.name} میزبان شد`
          : `🚪 ${myName} از اتاق خارج شد`;

        tx.update(roomRef, {
          hostUid: nextHost.uid,
          hostName: nextHost.name,
          hostEpoch: wasHost ? Number(data.hostEpoch || 1) + 1 : Number(data.hostEpoch || 1),
          players: updatedPlayers,
          match: updatedMatch,
          lastActivityMs: now,
          roomNotice: {
            text: noticeText,
            at: now
          },
          updatedAt: serverTimestamp()
        });
      });
    }
  } finally {
    state.online.inFlightOps.leaving = false;
    setActiveSessionRoomCode('');
    unsubscribeCurrentRoom();
  }
}

// ==================== حذف کامل اتاق توسط میزبان ====================
export async function deleteOnlineRoomByHost() {
  const code = state.online.roomCode;
  if (!code || !state.fb.db) throw new Error('NO_ACTIVE_ROOM');

  const roomRef = getRoomDocRef(code);
  await withTimeout(deleteDoc(roomRef));
  removeUserVisitedRoom(code);
  unsubscribeCurrentRoom();
}

// ==================== اخراج یک عضو توسط میزبان (در انتظار یا حین مسابقه) ====================
export async function kickPlayerFromRoom(targetUid) {
  const code = state.online.roomCode;
  if (!code || !state.fb.db || !targetUid || String(targetUid) === String(state.myUid)) {
    throw new Error('INVALID_KICK_TARGET');
  }

  const roomRef = getRoomDocRef(code);
  const presRef = getRoomPresenceDocRef(code, targetUid);

  await runTransaction(state.fb.db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error('ROOM_NOT_FOUND');

    const data = snap.data();
    if (String(data.hostUid) !== String(state.myUid)) {
      throw new Error('NOT_HOST');
    }

    const now = getSyncedNow();
    const target = (data.players || []).find((p) => String(p.uid) === String(targetUid));
    if (!target) throw new Error('PLAYER_NOT_IN_ROOM');

    const updatedPlayers = (data.players || []).filter((p) => String(p.uid) !== String(targetUid));
    let updatedMatch = data.match || null;

    if (data.status === 'playing' && updatedMatch && Array.isArray(updatedMatch.players)) {
      const targetInMatch = updatedMatch.players.find(
        (mp) => String(mp.uid || mp.id) === String(targetUid)
      );
      if (targetInMatch && targetInMatch.alive && updatedMatch.phase !== 'victory') {
        const resolved = resolveEliminationPayload(updatedMatch, {
          playerId: targetInMatch.id,
          reason: `${target.name} توسط میزبان اخراج شد!`,
          correctAnswer: updatedMatch.currentChallenge?.correctAnswer || ''
        });
        updatedMatch = resolved.match;
      }
    }

    tx.delete(presRef);
    tx.update(roomRef, {
      players: updatedPlayers,
      match: updatedMatch,
      lastActivityMs: now,
      roomNotice: { text: `🚫 ${target.name} از اتاق اخراج شد`, at: now },
      updatedAt: serverTimestamp()
    });
  });
}

// ==================== افزودن ربات توسط میزبان ====================
export async function addBotToOnlineRoom() {
  const code = state.online.roomCode;
  if (!code || !state.fb.db) throw new Error('NO_ACTIVE_ROOM');

  const roomRef = getRoomDocRef(code);
  await runTransaction(state.fb.db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error('ROOM_NOT_FOUND');

    const data = snap.data();
    if (String(data.hostUid) !== String(state.myUid)) throw new Error('NOT_HOST');
    if (data.status !== 'waiting') throw new Error('ROOM_ALREADY_STARTED');

    const players = Array.isArray(data.players) ? [...data.players] : [];
    if (players.length >= Number(data.maxPlayers || MAX_PLAYERS)) {
      throw new Error('ROOM_FULL');
    }

    const now = getSyncedNow();
    const usedNames = new Set(players.map((p) => p.name));
    const botName = BOT_NAMES.find((n) => !usedNames.has(n)) || `ربات ${players.length + 1}`;
    const botAvatar = AVATARS[(players.length + 2) % AVATARS.length];
    const botId = `bot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;

    players.push({
      id: botId,
      uid: botId,
      name: botName,
      avatar: botAvatar,
      isBot: true,
      isHost: false,
      isReady: true,
      sessionScore: 0,
      joinedAtMs: now
    });

    tx.update(roomRef, {
      players,
      lastActivityMs: now,
      updatedAt: serverTimestamp()
    });
  });
}

// ==================== تغییر بازی انتخاب‌شده در اتاق توسط میزبان ====================
export async function updateOnlineRoomGame(gameType) {
  const code = state.online.roomCode;
  if (!code || !state.fb.db) throw new Error('NO_ACTIVE_ROOM');

  const roomRef = getRoomDocRef(code);
  await runTransaction(state.fb.db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error('ROOM_NOT_FOUND');
    const data = snap.data();
    if (String(data.hostUid) !== String(state.myUid)) throw new Error('NOT_HOST');
    if (data.status !== 'waiting') throw new Error('ROOM_ALREADY_STARTED');
    tx.update(roomRef, {
      game: gameType,
      lastActivityMs: getSyncedNow(),
      updatedAt: serverTimestamp()
    });
  });
}

// ==================== صفر کردن امتیازات تجمعی اتاق توسط میزبان ====================
export async function resetOnlineRoomScores() {
  const code = state.online.roomCode;
  if (!code || !state.fb.db) throw new Error('NO_ACTIVE_ROOM');

  const roomRef = getRoomDocRef(code);
  await runTransaction(state.fb.db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error('ROOM_NOT_FOUND');
    const data = snap.data();
    if (String(data.hostUid) !== String(state.myUid)) throw new Error('NOT_HOST');

    const now = getSyncedNow();
    const resetPlayers = (data.players || []).map((p) => ({
      ...p,
      sessionScore: 0
    }));

    const updates = {
      players: resetPlayers,
      lastActivityMs: now,
      roomNotice: {
        text: '🔄 امتیازات اتاق صفر شد',
        at: now
      },
      updatedAt: serverTimestamp()
    };

    if (data.match && Array.isArray(data.match.players)) {
      updates['match.players'] = data.match.players.map((mp) => ({
        ...mp,
        sessionScore: 0
      }));
    }

    tx.update(roomRef, updates);
  });
}

// ==================== شروع اتمیک مسابقه آنلاین (بررسی میزبان + وضعیت waiting + جلوگیری از شروع چندباره) ====================
export async function startOnlineMatch(initialMatchPayload) {
  const code = state.online.roomCode;
  if (!code || !state.fb.db) throw new Error('NO_ACTIVE_ROOM');
  if (state.online.inFlightOps.starting) throw new Error('OPERATION_IN_PROGRESS');

  state.online.inFlightOps.starting = true;
  try {
    const roomRef = getRoomDocRef(code);
    await runTransaction(state.fb.db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) throw new Error('ROOM_NOT_FOUND');

      const data = snap.data();
      if (String(data.hostUid) !== String(state.myUid)) {
        throw new Error('NOT_HOST');
      }
      if (data.status !== 'waiting') {
        throw new Error('MATCH_ALREADY_STARTED');
      }

      const players = Array.isArray(data.players) ? data.players : [];
      if (players.length < 2) {
        throw new Error('NOT_ENOUGH_PLAYERS');
      }

      tx.update(roomRef, {
        status: 'playing',
        match: {
          ...initialMatchPayload,
          hostEpoch: Number(data.hostEpoch || 1),
          turnSeq: 1
        },
        lastActivityMs: getSyncedNow(),
        updatedAt: serverTimestamp()
      });
    });
  } finally {
    state.online.inFlightOps.starting = false;
  }
}

// ==================== به‌روزرسانی اتمیک وضعیت مسابقه آنلاین (با گزارش خطای واقعی) ====================
export async function commitOnlineMatchTransaction(mutatorFn) {
  const code = state.online.roomCode;
  if (!code || !state.fb.db || typeof mutatorFn !== 'function') {
    throw new Error('NO_ACTIVE_MATCH');
  }

  const roomRef = getRoomDocRef(code);
  return await runTransaction(state.fb.db, async (tx) => {
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error('ROOM_NOT_FOUND');

    const data = snap.data();
    if (data.status !== 'playing' || !data.match) {
      throw new Error('MATCH_NOT_ACTIVE');
    }

    const nextMatch = mutatorFn(data.match, data);
    if (!nextMatch) {
      return null;
    }

    const now = getSyncedNow();
    const updates = {
      match: {
        ...nextMatch,
        turnSeq: Number(data.match.turnSeq || 0) + 1
      },
      lastActivityMs: now,
      updatedAt: serverTimestamp()
    };

    if (nextMatch.phase === 'victory' && Array.isArray(nextMatch.players)) {
      const scoreMap = new Map(
        nextMatch.players.map((mp) => [String(mp.uid || mp.id), Number(mp.sessionScore || 0)])
      );
      updates.players = (data.players || []).map((rp) => ({
        ...rp,
        sessionScore: scoreMap.has(String(rp.uid))
          ? scoreMap.get(String(rp.uid))
          : Number(rp.sessionScore || 0)
      }));
    }

    tx.update(roomRef, updates);
    return updates.match;
  });
}

// ==================== بازگرداندن اتاق به حالت انتظار پس از پایان دست ====================
export async function returnOnlineRoomToWaiting() {
  const code = state.online.roomCode;
  if (!code || !state.fb.db) return;

  const roomRef = getRoomDocRef(code);
  try {
    await runTransaction(state.fb.db, async (tx) => {
      const snap = await tx.get(roomRef);
      if (!snap.exists()) return;
      const data = snap.data();
      if (data.status === 'waiting') return;

      const now = getSyncedNow();
      const refreshedPlayers = (data.players || []).map((p) => ({
        ...p,
        isReady: p.isHost || p.isBot ? true : false
      }));

      tx.update(roomRef, {
        status: 'waiting',
        players: refreshedPlayers,
        match: null,
        lastActivityMs: now,
        updatedAt: serverTimestamp()
      });
    });
  } catch (e) {}
}

// ==================== بارگذاری فقط اتاق‌های فعال و قبلی خود کاربر ====================
export async function refreshUserPreviousActiveRooms(onListUpdate) {
  if (state.connection.status !== 'connected' || !state.fb.db) {
    if (typeof onListUpdate === 'function') onListUpdate([]);
    return [];
  }

  const visitedCodes = getUserVisitedRoomCodes();
  if (visitedCodes.length === 0) {
    if (typeof onListUpdate === 'function') onListUpdate([]);
    return [];
  }

  const now = getSyncedNow();
  const activeUserRooms = [];

  await Promise.all(
    visitedCodes.map(async (code) => {
      try {
        const ref = getRoomDocRef(code);
        const snap = await runTransaction(state.fb.db, async (tx) => {
          const s = await tx.get(ref);
          if (!s.exists()) return null;
          const d = s.data();
          if ((d.players || []).length === 0 || isRoomStale(d, now)) {
            tx.delete(ref);
            return null;
          }
          return d;
        });

        if (!snap) {
          removeUserVisitedRoom(code);
          return;
        }

        const players = Array.isArray(snap.players) ? snap.players : [];
        const isStillMember = players.some((p) => String(p.uid) === String(state.myUid));
        const canRejoinWaiting =
          snap.status === 'waiting' && players.length < Number(snap.maxPlayers || MAX_PLAYERS);

        if (!isStillMember && !canRejoinWaiting) {
          removeUserVisitedRoom(code);
          return;
        }

        activeUserRooms.push({
          code,
          game: snap.game || 'quiz',
          hostName: snap.hostName || 'میزبان',
          status: snap.status || 'waiting',
          isStillMember,
          playersCount: players.length,
          maxPlayers: Number(snap.maxPlayers || MAX_PLAYERS)
        });
      } catch (e) {}
    })
  );

  if (typeof onListUpdate === 'function') {
    onListUpdate(activeUserRooms);
  }
  return activeUserRooms;
}
