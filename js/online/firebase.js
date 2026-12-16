// ==================== احراز هویت ایمن (authStateReady)، ماشین وضعیت اتصال و همگام‌سازی Firestore ====================
import {
  initializeApp,
  getApps,
  getApp
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
import {
  getAuth,
  signInAnonymously,
  signInWithCustomToken
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  collection,
  runTransaction,
  serverTimestamp,
  query,
  orderBy,
  limit,
  arrayUnion,
  increment
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';

import { APP_ID, getFirebaseConfig } from '../config.js';
import { state } from '../state.js';
import {
  setRemoteScoreSyncHandler,
  updateLobbyScoreBadge
} from '../core/scoring.js';

export {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  collection,
  runTransaction,
  serverTimestamp,
  query,
  orderBy,
  limit,
  arrayUnion,
  increment
};

// ==================== مسیرهای استاندارد کالکشن‌ها و زیرکالکشن مستقل Presence ====================
export function getRoomsCollectionRef() {
  return collection(state.fb.db, 'artifacts', APP_ID, 'public', 'data', 'rooms');
}

export function getRoomDocRef(roomCode) {
  return doc(
    state.fb.db,
    'artifacts',
    APP_ID,
    'public',
    'data',
    'rooms',
    String(roomCode).toUpperCase()
  );
}

export function getRoomPresenceCollectionRef(roomCode) {
  return collection(
    state.fb.db,
    'artifacts',
    APP_ID,
    'public',
    'data',
    'rooms',
    String(roomCode).toUpperCase(),
    'presence'
  );
}

export function getRoomPresenceDocRef(roomCode, uid) {
  return doc(
    state.fb.db,
    'artifacts',
    APP_ID,
    'public',
    'data',
    'rooms',
    String(roomCode).toUpperCase(),
    'presence',
    String(uid)
  );
}

export function getLeaderboardCollectionRef() {
  return collection(state.fb.db, 'artifacts', APP_ID, 'public', 'data', 'leaderboard');
}

export function getLeaderboardDocRef(uid) {
  return doc(
    state.fb.db,
    'artifacts',
    APP_ID,
    'public',
    'data',
    'leaderboard',
    String(uid)
  );
}

export function getWordSuggestionsCollectionRef() {
  return collection(state.fb.db, 'artifacts', APP_ID, 'public', 'data', 'word_suggestions');
}

// ==================== ماشین وضعیت اتصال (7 حالت رسمی) ====================
let connectionListeners = new Set();
let reconnectCallback = null;
let initInFlightPromise = null;
let networkWatchersAttached = false;

export function onConnectionStateChange(listener) {
  if (typeof listener !== 'function') return () => {};
  connectionListeners.add(listener);
  return () => connectionListeners.delete(listener);
}

export function setOnReconnectRecoveryHandler(handler) {
  reconnectCallback = typeof handler === 'function' ? handler : null;
}

function formatFirebaseErrorReason(err) {
  const code = String(err?.code || err?.message || '');
  if (code.includes('MISSING_CONFIG')) {
    return 'تنظیمات آنلاین وارد نشده است';
  }
  if (code.includes('unauthorized-domain')) {
    return 'دامنه مجاز نیست (با localhost یا گیت‌هاب باز کنید)';
  }
  if (code.includes('operation-not-allowed') || code.includes('admin-restricted-operation')) {
    return 'ورود Anonymous در Firebase فعال نیست';
  }
  if (code.includes('api-key-not-valid') || code.includes('invalid-api-key')) {
    return 'مقدار apiKey در تنظیمات نامعتبر است';
  }
  if (code.includes('permission-denied')) {
    return 'دسترسی Firestore مسدود است (Security Rules را بررسی کنید)';
  }
  if (code.includes('network-request-failed') || code.includes('unavailable') || code.includes('offline')) {
    return 'قطع ارتباط با سرور (در حال تلاش مجدد...)';
  }
  return code ? `خطای اتصال (${code})` : 'خطا در اتصال آنلاین';
}

export function setConnectionState(newStatus, errorDetail = null) {
  const prevStatus = state.connection.status;
  state.connection.status = newStatus;
  state.connection.lastError = errorDetail;

  const isConnected = newStatus === 'connected';
  state.fb.ready = isConnected;
  state.fb.error = errorDetail;

  if (newStatus === 'connected') {
    state.connection.firestoreVerified = true;
    state.connection.reconnectAttempt = 0;
    state.connection.isReconnecting = false;
  }

  updateConnectionBadgesUI(newStatus, errorDetail);

  if (prevStatus !== newStatus) {
    connectionListeners.forEach((fn) => {
      try {
        fn(newStatus, prevStatus, errorDetail);
      } catch (e) {}
    });
  }
}

function updateConnectionBadgesUI(status, errorDetail) {
  const dot = document.getElementById('online-status-dot');
  const label = document.getElementById('online-status-text');
  const warnBox = document.getElementById('online-config-warning');
  const createBtn = document.getElementById('create-room-btn');
  const joinBtn = document.getElementById('join-room-btn');
  const roomConnPill = document.getElementById('room-connection-pill');

  const statusMeta = {
    initializing: {
      dot: 'w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse',
      text: 'در حال راه‌اندازی...',
      textCls: 'text-xs font-bold text-slate-300',
      pill: '🟡 در حال اتصال...'
    },
    authenticating: {
      dot: 'w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse',
      text: 'در حال احراز هویت...',
      textCls: 'text-xs font-bold text-slate-300',
      pill: '🟡 احراز هویت...'
    },
    connecting: {
      dot: 'w-2.5 h-2.5 rounded-full bg-cyan-400 animate-pulse',
      text: 'در حال اتصال به دیتابیس...',
      textCls: 'text-xs font-bold text-cyan-300',
      pill: '🟡 اتصال به سرور...'
    },
    connected: {
      dot: 'w-2.5 h-2.5 rounded-full bg-emerald-400',
      text: 'متصل به سرور آنلاین',
      textCls: 'text-xs font-bold text-emerald-300',
      pill: '🟢 متصل'
    },
    reconnecting: {
      dot: 'w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping',
      text: 'در حال اتصال مجدد به سرور...',
      textCls: 'text-xs font-bold text-amber-300',
      pill: '🟡 اتصال مجدد...'
    },
    disconnected: {
      dot: 'w-2.5 h-2.5 rounded-full bg-rose-500',
      text: 'اینترنت قطع است (تلاش مجدد با وصل شبکه)',
      textCls: 'text-xs font-bold text-rose-300',
      pill: '🔴 آفلاین'
    },
    error: {
      dot: 'w-2.5 h-2.5 rounded-full bg-rose-500',
      text: formatFirebaseErrorReason(errorDetail),
      textCls: 'text-xs font-bold text-rose-300 cursor-pointer underline decoration-dotted',
      pill: '🔴 خطای اتصال'
    }
  };

  const meta = statusMeta[status] || statusMeta.initializing;

  if (dot) dot.className = meta.dot;
  if (label) {
    label.textContent = meta.text;
    label.className = meta.textCls;
    label.onclick = status === 'error' || status === 'disconnected' ? () => triggerControlledReconnect('manual_tap') : null;
  }

  if (roomConnPill) {
    roomConnPill.textContent = meta.pill;
    roomConnPill.classList.toggle('hidden', status === 'connected');
  }

  if (warnBox) {
    warnBox.classList.toggle('hidden', errorDetail !== 'MISSING_CONFIG');
  }

  const isReady = status === 'connected';
  if (createBtn && !state.online.inFlightOps.creating) {
    createBtn.disabled = !isReady;
  }
  if (joinBtn && !state.online.inFlightOps.joining) {
    joinBtn.disabled = !isReady;
  }
}

// ==================== اثبات واقعی اتصال Firestore + همگام‌سازی ساعت سرور ====================
async function verifyFirestoreAndSyncClock(uid) {
  const clockRef = doc(state.fb.db, 'artifacts', APP_ID, 'users', uid, 'meta', 'clock');
  const t0 = Date.now();
  await setDoc(clockRef, { pingAt: serverTimestamp(), uid }, { merge: true });
  const snap = await getDoc(clockRef);
  const t1 = Date.now();

  if (!snap.exists()) {
    throw new Error('FIRESTORE_VERIFY_FAILED');
  }

  const serverTs = snap.data()?.pingAt;
  if (serverTs && typeof serverTs.toMillis === 'function') {
    const serverMs = serverTs.toMillis();
    const rtt = Math.max(0, t1 - t0);
    const estimatedServerNow = serverMs + rtt / 2;
    state.fb.serverTimeOffsetMs = Math.round(estimatedServerNow - t1);
  }
  return true;
}

// ==================== مدیریت خطای Listener و Reconnect کنترل‌شده (بدون اجرای چندباره) ====================
export function reportListenerError(source, err) {
  console.warn(`[Firestore Listener Error:${source}]`, err?.code || err?.message || err);
  if (!navigator.onLine) {
    setConnectionState('disconnected', err?.code || 'OFFLINE');
    return;
  }
  triggerControlledReconnect(`listener_${source}`);
}

export function triggerControlledReconnect(reason = 'unknown') {
  if (state.connection.isReconnecting) return;
  if (state.connection.lastError === 'MISSING_CONFIG') return;

  if (!navigator.onLine) {
    setConnectionState('disconnected', 'OFFLINE');
    return;
  }

  state.connection.isReconnecting = true;
  state.connection.reconnectAttempt += 1;
  const attempt = state.connection.reconnectAttempt;
  const backoffMs = Math.min(8000, 1000 * Math.pow(1.6, Math.min(attempt - 1, 4)));

  setConnectionState('reconnecting', reason);

  if (state.timers.reconnectTimeout) {
    clearTimeout(state.timers.reconnectTimeout);
  }

  state.timers.reconnectTimeout = setTimeout(async () => {
    state.timers.reconnectTimeout = null;
    try {
      const ok = await initFirebase({ forceVerify: true });
      state.connection.isReconnecting = false;
      if (ok && reconnectCallback) {
        await reconnectCallback(reason);
      }
    } catch (e) {
      state.connection.isReconnecting = false;
      if (attempt < 5 && navigator.onLine) {
        triggerControlledReconnect(reason);
      } else {
        setConnectionState('error', e?.code || e?.message || 'RECONNECT_FAILED');
      }
    }
  }, backoffMs);
}

function attachNetworkAndVisibilityWatchers() {
  if (networkWatchersAttached) return;
  networkWatchersAttached = true;

  window.addEventListener('offline', () => {
    setConnectionState('disconnected', 'BROWSER_OFFLINE');
  });

  window.addEventListener('online', () => {
    if (state.connection.status !== 'connected') {
      triggerControlledReconnect('browser_online');
    }
  });

  // بازگشت Telegram Mini App از پس‌زمینه به پیش‌زمینه
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (state.connection.status !== 'connected') {
        triggerControlledReconnect('app_foreground');
      } else if (reconnectCallback && state.online.roomCode) {
        reconnectCallback('app_foreground').catch(() => {});
      }
    }
  });
}

// ==================== اتصال جدول امتیازات جهانی ====================
function subscribeGlobalLeaderboard() {
  if (!state.fb.db) return;

  if (state.online.unsubLeaderboard) {
    state.online.unsubLeaderboard();
    state.online.unsubLeaderboard = null;
  }

  try {
    const lbQuery = query(
      getLeaderboardCollectionRef(),
      orderBy('totalScore', 'desc'),
      limit(50)
    );

    state.online.unsubLeaderboard = onSnapshot(
      lbQuery,
      (snapshot) => {
        const list = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          if (data) {
            list.push({
              uid: docSnap.id,
              ...data
            });
          }
        });
        state.leaderboard.globalEntries = list;
        updateLobbyScoreBadge();
      },
      (err) => {
        console.warn('Leaderboard snapshot warning:', err?.code || err?.message);
      }
    );
  } catch (e) {}

  setRemoteScoreSyncHandler(async (payload) => {
    if (!state.fb.ready || !state.fb.db || !payload?.uid) return;
    const ref = getLeaderboardDocRef(payload.uid);
    await setDoc(
      ref,
      {
        uid: payload.uid,
        name: payload.name || state.myName,
        avatar: payload.avatar || state.myAvatar,
        totalScore: Number(payload.totalScore || 0),
        wins: Number(payload.wins || 0),
        matches: Number(payload.matches || 0),
        byGame: payload.byGame || {
          quiz: 0,
          words: 0,
          math: 0,
          stroop: 0,
          spy: 0,
          pattern: 0
        },
        updatedAt: serverTimestamp()
      },
      { merge: true }
    );
  });
}

// ==================== راه‌اندازی ایمن Firebase (بدون ساخت UID تکراری و بدون تکیه بر تایمر کوتاه) ====================
export async function initFirebase({ forceVerify = false } = {}) {
  attachNetworkAndVisibilityWatchers();

  if (state.connection.status === 'connected' && !forceVerify && state.fb.db && state.myUid) {
    return true;
  }

  if (initInFlightPromise) {
    return initInFlightPromise;
  }

  initInFlightPromise = (async () => {
    const cfg = getFirebaseConfig();

    if (!cfg || !cfg.apiKey || !cfg.projectId) {
      state.connection.authReady = false;
      state.connection.firestoreVerified = false;
      setConnectionState('error', 'MISSING_CONFIG');
      return false;
    }

    if (!navigator.onLine) {
      setConnectionState('disconnected', 'OFFLINE');
      return false;
    }

    try {
      if (!state.connection.isReconnecting) {
        setConnectionState('initializing', null);
      }

      const app = getApps().length > 0 ? getApp() : initializeApp(cfg);
      const auth = getAuth(app);
      const db = getFirestore(app);

      state.fb.app = app;
      state.fb.auth = auth;
      state.fb.db = db;

      // ۱. انتظار قطعی برای آماده شدن وضعیت نشست قبلی Firebase (بدون ساخت UID جدید قبل از بازیابی)
      if (!state.connection.isReconnecting) {
        setConnectionState('authenticating', null);
      }

      if (typeof auth.authStateReady === 'function') {
        await auth.authStateReady();
      }

      let user = auth.currentUser;
      if (!user) {
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          const cred = await signInWithCustomToken(auth, __initial_auth_token);
          user = cred?.user || null;
        } else {
          const cred = await signInAnonymously(auth);
          user = cred?.user || null;
        }
      }

      const uid = user?.uid;
      if (!uid) {
        throw new Error('AUTH_UID_MISSING');
      }

      state.connection.authReady = true;
      state.myUid = uid;
      if (state.localSetupPlayers[0]) {
        state.localSetupPlayers[0].uid = uid;
      }

      // ۲. Auth تمام شد؛ اکنون اتصال واقعی Firestore را با نوشتن/خواندن سند ساعت سرور تایید می‌کنیم
      if (!state.connection.isReconnecting) {
        setConnectionState('connecting', null);
      }

      await verifyFirestoreAndSyncClock(uid);

      setConnectionState('connected', null);
      subscribeGlobalLeaderboard();
      return true;
    } catch (err) {
      console.error('Firebase initialization failed:', err);
      state.connection.firestoreVerified = false;
      const errCode = err?.code || err?.message || 'FIREBASE_INIT_ERROR';
      if (!navigator.onLine) {
        setConnectionState('disconnected', errCode);
      } else {
        setConnectionState('error', errCode);
      }
      return false;
    }
  })();

  try {
    return await initInFlightPromise;
  } finally {
    initInFlightPromise = null;
  }
}