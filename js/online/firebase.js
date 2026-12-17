// ==================== اتصال پایدار به Firebase با بازیابی خودکار پس از قطع اینترنت و تغییر VPN ====================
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
  initializeFirestore,
  enableNetwork,
  disableNetwork,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  collection,
  runTransaction,
  writeBatch,
  serverTimestamp,
  query,
  where,
  orderBy,
  limit,
  arrayUnion,
  increment,
  deleteField
} from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js';

import { APP_ID, getFirebaseConfig } from '../config.js';
import { state } from '../state.js';
import {
  setRemoteScoreSyncHandler,
  updateLobbyScoreBadge
} from '../core/scoring.js';

// بازصادرات کامل توابع Firestore برای سازگاری ۱۰۰٪ با roomService.js، reactions.js و main.js
export {
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  collection,
  runTransaction,
  writeBatch,
  serverTimestamp,
  query,
  where,
  orderBy,
  limit,
  arrayUnion,
  increment,
  deleteField,
  enableNetwork,
  disableNetwork
};

// ==================== متغیرهای مدیریت اتصال مجدد و جلوگیری از تداخل ====================
let initInFlightPromise = null;
let reconnectTimer = null;
let reconnectAttempts = 0;
let networkListenersBound = false;
let lastHiddenAt = 0;
const reconnectListeners = new Set();
let reconnectRecoveryHandler = null;

const REQUEST_TIMEOUT_MS = 9000;
const MAX_RETRY_DELAY_MS = 15000;

// ==================== مسیرهای استاندارد کالکشن‌ها و اسناد در Firestore ====================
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

export function getRoomSecretsCollectionRef(roomCode) {
  return collection(
    state.fb.db,
    'artifacts',
    APP_ID,
    'public',
    'data',
    'rooms',
    String(roomCode).toUpperCase(),
    'secrets'
  );
}

export function getRoomSecretDocRef(roomCode, secretId = 'current_challenge') {
  return doc(
    state.fb.db,
    'artifacts',
    APP_ID,
    'public',
    'data',
    'rooms',
    String(roomCode).toUpperCase(),
    'secrets',
    String(secretId)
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

// ==================== ابزار Timeout برای جلوگیری از قفل شدن درخواست‌ها هنگام قطع VPN ====================
function withTimeout(promise, ms = REQUEST_TIMEOUT_MS, errorCode = 'NETWORK_TIMEOUT') {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(errorCode));
    }, ms);

    Promise.resolve(promise)
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

// ثبت شنونده برای بخش‌های دیگر (مثل roomService) هنگام برقراری مجدد اتصال
export function onFirebaseReconnect(callback) {
  if (typeof callback === 'function') {
    reconnectListeners.add(callback);
  }
  return () => reconnectListeners.delete(callback);
}

// ثبت هندلر اختصاصی بازیابی اتاق (استفاده‌شده در roomService.js پس از قطع و وصل VPN)
export function setOnReconnectRecoveryHandler(handler) {
  reconnectRecoveryHandler = typeof handler === 'function' ? handler : null;
}

function notifyReconnectListeners() {
  if (typeof reconnectRecoveryHandler === 'function') {
    try {
      reconnectRecoveryHandler();
    } catch (e) {
      console.warn('Reconnect recovery handler error:', e);
    }
  }
  reconnectListeners.forEach((cb) => {
    try {
      cb();
    } catch (e) {
      console.warn('Reconnect listener error:', e);
    }
  });
}

function formatFirebaseErrorReason(err) {
  const code = String(err?.code || err?.message || '');
  if (!navigator.onLine) {
    return 'اینترنت قطع است (در انتظار اتصال...)';
  }
  if (code.includes('unauthorized-domain')) {
    return 'دامنه مجاز نیست (با گیت‌هاب یا تلگرام باز کنید)';
  }
  if (code.includes('operation-not-allowed') || code.includes('admin-restricted-operation')) {
    return 'ورود Anonymous در Firebase فعال نیست';
  }
  if (code.includes('api-key-not-valid') || code.includes('invalid-api-key')) {
    return 'مقدار apiKey در تنظیمات نامعتبر است';
  }
  if (
    code.includes('network-request-failed') ||
    code.includes('NETWORK_TIMEOUT') ||
    code.includes('unavailable') ||
    code.includes('deadline-exceeded')
  ) {
    return 'عدم اتصال به سرور / VPN (برای تلاش مجدد بزنید)';
  }
  return code ? `خطای اتصال (${code})` : 'خطا در اتصال آنلاین';
}

// ==================== بروزرسانی وضعیت اتصال و دکمه‌ها در لابی ====================
function setOnlineConnectionUI(status, text, showConfigWarning = false) {
  const dot = document.getElementById('online-status-dot');
  const label = document.getElementById('online-status-text');
  const warnBox = document.getElementById('online-config-warning');
  const createBtn = document.getElementById('create-room-btn');
  const joinBtn = document.getElementById('join-room-btn');

  if (dot) {
    if (status === 'connected') {
      dot.className = 'w-2.5 h-2.5 rounded-full bg-emerald-400';
    } else if (status === 'error' || status === 'missing' || status === 'offline') {
      dot.className = 'w-2.5 h-2.5 rounded-full bg-rose-500';
    } else {
      dot.className = 'w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse';
    }
  }

  if (label) {
    label.textContent = text;
    if (status === 'error' || status === 'offline') {
      label.className = 'text-xs font-bold text-rose-300 cursor-pointer underline decoration-dotted';
      label.onclick = () => forceReconnectFirebase();
    } else {
      label.className = 'text-xs font-bold text-slate-300';
      label.onclick = null;
    }
  }

  if (warnBox) {
    warnBox.classList.toggle('hidden', !showConfigWarning);
  }

  const isReady = status === 'connected';
  if (createBtn) createBtn.disabled = !isReady;
  if (joinBtn) joinBtn.disabled = !isReady;
}

// ==================== زمان‌بندی تلاش مجدد خودکار با Exponential Backoff ====================
function clearReconnectTimer() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleAutoReconnect() {
  clearReconnectTimer();
  if (!navigator.onLine) return;

  reconnectAttempts += 1;
  const delay = Math.min(MAX_RETRY_DELAY_MS, 2500 * Math.pow(1.45, Math.min(reconnectAttempts - 1, 5)));

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!state.fb.ready && navigator.onLine) {
      initFirebase({ isRetry: true });
    }
  }, Math.round(delay));
}

// ==================== گزارش خطا و بازیابی شنونده‌های زنده (onSnapshot) از roomService ====================
export function reportListenerError(err, source = 'listener') {
  console.warn(`Firestore listener error (${source}):`, err?.code || err?.message || err);
  const code = String(err?.code || err?.message || '');
  const isNetworkIssue =
    !navigator.onLine ||
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('network-request-failed') ||
    code.includes('NETWORK_TIMEOUT') ||
    code.includes('aborted') ||
    code.includes('cancelled');

  if (isNetworkIssue) {
    state.fb.ready = false;
    state.fb.error = code || 'LISTENER_OFFLINE';
    setOnlineConnectionUI('error', formatFirebaseErrorReason(err), false);
    scheduleAutoReconnect();
  }
}

export function reportListenerSuccess() {
  if (!state.fb.ready && state.fb.db && state.myUid) {
    state.fb.ready = true;
    state.fb.error = null;
    reconnectAttempts = 0;
    clearReconnectTimer();
    setOnlineConnectionUI('connected', 'متصل به سرور آنلاین', false);
    notifyReconnectListeners();
  }
}

// ==================== ریست سوکت شبکه Firestore (رفع قفل شدن پس از تغییر VPN) ====================
async function resetFirestoreNetworkSocket(db) {
  if (!db) return;
  try {
    await withTimeout(disableNetwork(db), 2500, 'DISABLE_NET_TIMEOUT');
  } catch (e) {}
  try {
    await withTimeout(enableNetwork(db), 4000, 'ENABLE_NET_TIMEOUT');
  } catch (e) {}
}

// ==================== محاسبه اختلاف ساعت دستگاه با سرور + تست واقعی دسترسی به Firestore ====================
async function syncServerClockAndVerify(uid) {
  if (!state.fb.db || !uid) return false;

  const clockRef = doc(state.fb.db, 'artifacts', APP_ID, 'users', uid, 'meta', 'clock');
  const t0 = Date.now();
  await withTimeout(
    setDoc(clockRef, { pingAt: serverTimestamp() }, { merge: true }),
    REQUEST_TIMEOUT_MS,
    'NETWORK_TIMEOUT'
  );
  const snap = await withTimeout(getDoc(clockRef), REQUEST_TIMEOUT_MS, 'NETWORK_TIMEOUT');
  const t1 = Date.now();

  const serverTs = snap.data()?.pingAt;
  if (serverTs && typeof serverTs.toMillis === 'function') {
    const serverMs = serverTs.toMillis();
    const rtt = Math.max(0, t1 - t0);
    const estimatedServerNow = serverMs + rtt / 2;
    state.fb.serverTimeOffsetMs = Math.round(estimatedServerNow - t1);
  }
  return true;
}

// ==================== اتصال جدول امتیازات جهانی با تشخیص قطع شبکه ====================
function subscribeGlobalLeaderboard() {
  if (!state.fb.db) return;

  if (state.online.unsubLeaderboard) {
    try {
      state.online.unsubLeaderboard();
    } catch (e) {}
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

        // اگر از حالت خطا برگشت و دیتای تازه از سرور آمد، وضعیت را سبز کن
        if (!snapshot.metadata.fromCache && !state.fb.ready) {
          state.fb.ready = true;
          state.fb.error = null;
          reconnectAttempts = 0;
          clearReconnectTimer();
          setOnlineConnectionUI('connected', 'متصل به سرور آنلاین', false);
          notifyReconnectListeners();
        }
      },
      (err) => {
        console.warn('Leaderboard snapshot network error:', err?.code || err?.message);
        const code = String(err?.code || '');
        if (code === 'unavailable' || code === 'deadline-exceeded' || !navigator.onLine) {
          state.fb.ready = false;
          state.fb.error = code || 'OFFLINE';
          setOnlineConnectionUI('error', formatFirebaseErrorReason(err), false);
          scheduleAutoReconnect();
        }
      }
    );
  } catch (e) {}

  setRemoteScoreSyncHandler(async (payload) => {
    if (!state.fb.ready || !state.fb.db || !payload?.uid) return;
    try {
      const ref = getLeaderboardDocRef(payload.uid);
      await withTimeout(
        setDoc(
          ref,
          {
            uid: payload.uid,
            name: payload.name || state.myName,
            avatar: payload.avatar || state.myAvatar,
            totalScore: Number(payload.totalScore || 0),
            wins: Number(payload.wins || 0),
            matches: Number(payload.matches || 0),
            byGame: payload.byGame || { quiz: 0, words: 0, math: 0, stroop: 0 },
            updatedAt: serverTimestamp()
          },
          { merge: true }
        ),
        REQUEST_TIMEOUT_MS,
        'SCORE_SYNC_TIMEOUT'
      );
    } catch (e) {
      console.warn('Remote score sync skipped:', e?.message || e);
    }
  });
}

// ==================== شنونده‌های سیستم برای تشخیص قطع/وصل اینترنت و بازگشت از برنامه VPN ====================
function bindNetworkLifecycleListeners() {
  if (networkListenersBound) return;
  networkListenersBound = true;

  // ۱. وقتی اینترنت دستگاه کاملاً قطع می‌شود
  window.addEventListener('offline', () => {
    state.fb.ready = false;
    state.fb.error = 'OFFLINE';
    clearReconnectTimer();
    setOnlineConnectionUI('offline', 'اینترنت قطع است (در انتظار اتصال...)', false);
  });

  // ۲. وقتی اینترنت دوباره وصل می‌شود
  window.addEventListener('online', () => {
    reconnectAttempts = 0;
    forceReconnectFirebase();
  });

  // ۳. بسیار حیاتی در تلگرام: وقتی کاربر می‌رود VPN را روشن/خاموش می‌کند و به مینی‌اپ برمی‌گردد
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      lastHiddenAt = Date.now();
      return;
    }

    const awayMs = lastHiddenAt ? Date.now() - lastHiddenAt : 0;
    if (!state.fb.ready) {
      reconnectAttempts = 0;
      forceReconnectFirebase();
    } else if (awayMs >= 3500 && navigator.onLine) {
      // اگر بیش از ۳.۵ ثانیه خارج از اپ بوده (احتمال تغییر VPN)، سلامت اتصال را بررسی کن
      verifyOrRecoverActiveConnection();
    }
  });

  window.addEventListener('focus', () => {
    if (!state.fb.ready && navigator.onLine) {
      reconnectAttempts = 0;
      forceReconnectFirebase();
    }
  });
}

// ==================== بررسی سلامت اتصال فعلی پس از بازگشت از پس‌زمینه ====================
async function verifyOrRecoverActiveConnection() {
  if (initInFlightPromise || !state.fb.db || !state.myUid) return;

  try {
    await syncServerClockAndVerify(state.myUid);
  } catch (err) {
    console.warn('Connection stale after resume, resetting socket...', err?.message || err);
    await forceReconnectFirebase();
  }
}

// ==================== اتصال مجدد اجباری (با ریست سوکت شبکه Firestore) ====================
export async function forceReconnectFirebase() {
  clearReconnectTimer();
  state.fb.ready = false;

  if (state.fb.db) {
    setOnlineConnectionUI('connecting', 'در حال اتصال مجدد به سرور...', false);
    await resetFirestoreNetworkSocket(state.fb.db);
  }
  return initFirebase({ isRetry: true });
}

// ==================== اطمینان از آماده بودن اتصال قبل از ساخت یا ورود به اتاق ====================
export async function ensureFirebaseConnected() {
  if (state.fb.ready && state.fb.db && state.myUid && navigator.onLine) {
    return true;
  }
  return forceReconnectFirebase();
}

// ==================== مقداردهی اولیه اتصال ابری (مقاوم در برابر VPN و قطع اینترنت) ====================
export async function initFirebase({ isRetry = false } = {}) {
  bindNetworkLifecycleListeners();

  const cfg = getFirebaseConfig();
  if (!cfg || !cfg.apiKey || !cfg.projectId) {
    state.fb.ready = false;
    state.fb.error = 'MISSING_CONFIG';
    setOnlineConnectionUI('missing', 'تنظیمات آنلاین وارد نشده است', true);
    return false;
  }

  if (!navigator.onLine) {
    state.fb.ready = false;
    state.fb.error = 'OFFLINE';
    setOnlineConnectionUI('offline', 'اینترنت قطع است (در انتظار اتصال...)', false);
    return false;
  }

  // جلوگیری از اجرای همزمان چند درخواست اتصال
  if (initInFlightPromise) {
    return initInFlightPromise;
  }

  initInFlightPromise = (async () => {
    try {
      setOnlineConnectionUI(
        'connecting',
        isRetry ? 'در حال اتصال مجدد...' : 'در حال اتصال...',
        false
      );

      const app = getApps().length > 0 ? getApp() : initializeApp(cfg);
      const auth = getAuth(app);

      // فعال‌سازی experimentalAutoDetectLongPolling برای جلوگیری از قفل شدن Firestore پشت VPN
      let db = state.fb.db;
      if (!db) {
        try {
          db = initializeFirestore(app, {
            experimentalAutoDetectLongPolling: true
          });
        } catch (e) {
          db = getFirestore(app);
        }
      } else if (isRetry) {
        await resetFirestoreNetworkSocket(db);
      }

      state.fb.app = app;
      state.fb.auth = auth;
      state.fb.db = db;

      // اگر کاربر قبلاً لاگین شده همان را حفظ کن؛ در غیر این صورت با Timeout لاگین کن
      let uid = auth.currentUser?.uid || null;
      if (!uid) {
        let userCredential;
        if (typeof __initial_auth_token !== 'undefined' && __initial_auth_token) {
          userCredential = await withTimeout(
            signInWithCustomToken(auth, __initial_auth_token),
            REQUEST_TIMEOUT_MS,
            'NETWORK_TIMEOUT'
          );
        } else {
          userCredential = await withTimeout(
            signInAnonymously(auth),
            REQUEST_TIMEOUT_MS,
            'NETWORK_TIMEOUT'
          );
        }
        uid = userCredential?.user?.uid || null;
      }

      if (!uid) {
        throw new Error('AUTH_UID_MISSING');
      }

      state.myUid = uid;
      if (state.localSetupPlayers?.[0]) {
        state.localSetupPlayers[0].uid = uid;
      }

      // تست واقعی دسترسی به Firestore + همگام‌سازی ساعت سرور (با Timeout)
      await syncServerClockAndVerify(uid);

      state.fb.ready = true;
      state.fb.error = null;
      reconnectAttempts = 0;
      clearReconnectTimer();
      setOnlineConnectionUI('connected', 'متصل به سرور آنلاین', false);

      subscribeGlobalLeaderboard();
      notifyReconnectListeners();
      return true;
    } catch (err) {
      console.error('Firebase init/reconnect error:', err);
      state.fb.ready = false;
      state.fb.error = err?.code || err?.message || 'FIREBASE_INIT_ERROR';
      setOnlineConnectionUI('error', formatFirebaseErrorReason(err), false);
      scheduleAutoReconnect();
      return false;
    } finally {
      initInFlightPromise = null;
    }
  })();

  return initInFlightPromise;
}
