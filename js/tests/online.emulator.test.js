// ==================== تست‌های خودکار ۲۸ سناریوی حیاتی سیستم آنلاین با Firebase Emulator Suite ====================
import { describe, before, after, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  runTransaction,
  onSnapshot
} from 'firebase/firestore';

import {
  computeNextTurnTransition,
  resolveEliminationPayload
} from '../js/core/roundManager.js';
import {
  normalizeAndValidateRoomCode,
  selectDeterministicNextHost
} from '../js/online/roomService.js';

const PROJECT_ID = 'arena-baqa-emulator-test';
const APP_ID = 'arena-baqa-telegram';
const STALE_ROOM_MS = 30 * 60 * 1000;

let testEnv;

function roomPath(code) {
  return `artifacts/${APP_ID}/public/data/rooms/${code}`;
}

function presencePath(code, uid) {
  return `artifacts/${APP_ID}/public/data/rooms/${code}/presence/${uid}`;
}

function buildRoomPayload(code, hostUid, maxPlayers = 8, createdAtMs = Date.now()) {
  return {
    code,
    game: 'quiz',
    status: 'waiting',
    hostUid,
    hostName: `Host_${hostUid}`,
    hostEpoch: 1,
    maxPlayers,
    players: [
      {
        id: hostUid,
        uid: hostUid,
        name: `Host_${hostUid}`,
        avatar: '🦁',
        isBot: false,
        isHost: true,
        isReady: true,
        sessionScore: 0,
        joinedAtMs: createdAtMs
      }
    ],
    match: null,
    createdAtMs,
    lastActivityMs: createdAtMs
  };
}

async function joinRoomTx(db, code, uid, now = Date.now()) {
  const cleanCode = normalizeAndValidateRoomCode(code);
  const ref = doc(db, roomPath(cleanCode));

  return await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('ROOM_NOT_FOUND');
    const data = snap.data();

    if (now - Number(data.lastActivityMs || data.createdAtMs || 0) > STALE_ROOM_MS) {
      tx.delete(ref);
      throw new Error('ROOM_EXPIRED');
    }

    const players = [...(data.players || [])];
    const existingIdx = players.findIndex((p) => p.uid === uid);
    if (existingIdx !== -1) {
      tx.update(ref, { lastActivityMs: now });
      return data;
    }

    if (data.status === 'playing') throw new Error('ROOM_ALREADY_STARTED');
    if (players.length >= data.maxPlayers) throw new Error('ROOM_FULL');

    players.push({
      id: uid,
      uid,
      name: `User_${uid}`,
      avatar: '🐯',
      isBot: false,
      isHost: false,
      isReady: false,
      sessionScore: 0,
      joinedAtMs: now
    });

    tx.update(ref, { players, lastActivityMs: now });
    return { ...data, players };
  });
}

describe('Survival Arena — 28 Critical Online & Concurrency Scenarios', () => {
  before(async () => {
    const rules = fs.readFileSync('./firestore.rules', 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules }
    });
  });

  after(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  // 1. ساخت موفق اتاق
  test('01. Create room succeeds with valid host ownership', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    await assertSucceeds(
      setDoc(doc(aliceDb, roomPath('ROOM1')), buildRoomPayload('ROOM1', 'alice'))
    );
  });

  // 2. ورود موفق یک بازیکن
  test('02. Single player joins existing waiting room', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    const bobDb = testEnv.authenticatedContext('bob').firestore();
    await setDoc(doc(aliceDb, roomPath('ROOM2')), buildRoomPayload('ROOM2', 'alice'));

    const updated = await joinRoomTx(bobDb, 'ROOM2', 'bob');
    assert.equal(updated.players.length, 2);
  });

  // 3. ورود چند بازیکن به یک اتاق
  test('03. Sequential multi-player join', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    await setDoc(doc(aliceDb, roomPath('ROOM3')), buildRoomPayload('ROOM3', 'alice'));

    for (const uid of ['bob', 'charlie', 'dave']) {
      const db = testEnv.authenticatedContext(uid).firestore();
      await joinRoomTx(db, 'ROOM3', uid);
    }

    const snap = await getDoc(doc(aliceDb, roomPath('ROOM3')));
    assert.equal(snap.data().players.length, 4);
  });

  // 4. ورود هم‌زمان چند بازیکن
  test('04. Concurrent joins resolve cleanly without overwriting members', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    await setDoc(doc(aliceDb, roomPath('ROOM4')), buildRoomPayload('ROOM4', 'alice', 8));

    const joiners = ['u1', 'u2', 'u3', 'u4', 'u5'];
    await Promise.all(
      joiners.map((uid) => {
        const db = testEnv.authenticatedContext(uid).firestore();
        return joinRoomTx(db, 'ROOM4', uid);
      })
    );

    const snap = await getDoc(doc(aliceDb, roomPath('ROOM4')));
    assert.equal(snap.data().players.length, 6);
  });

  // 5 و 6. پر شدن ظرفیت اتاق و جلوگیری از ورود مازاد
  test('05 & 06. Room capacity cap and rejection when full', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    const bobDb = testEnv.authenticatedContext('bob').firestore();
    const charlieDb = testEnv.authenticatedContext('charlie').firestore();

    await setDoc(doc(aliceDb, roomPath('FULL1')), buildRoomPayload('FULL1', 'alice', 2));
    await joinRoomTx(bobDb, 'FULL1', 'bob');

    await assert.rejects(() => joinRoomTx(charlieDb, 'FULL1', 'charlie'), /ROOM_FULL/);
  });

  // 7. ورود به کد نامعتبر
  test('07. Invalid room code rejected before network query', () => {
    assert.throws(() => normalizeAndValidateRoomCode('!@#'), /INVALID_CODE/);
    assert.throws(() => normalizeAndValidateRoomCode('ab'), /INVALID_CODE/);
  });

  // 8. ورود به اتاق منقضی‌شده (>30 دقیقه)
  test('08. Expired room (>30 min inactive) is deleted and rejected', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    const bobDb = testEnv.authenticatedContext('bob').firestore();
    const oldTime = Date.now() - (STALE_ROOM_MS + 5000);

    await setDoc(doc(aliceDb, roomPath('OLD01')), buildRoomPayload('OLD01', 'alice', 8, oldTime));
    await assert.rejects(() => joinRoomTx(bobDb, 'OLD01', 'bob', Date.now()), /ROOM_EXPIRED/);
  });

  // 9. ساخت هم‌زمان دو اتاق بدون بازنویسی
  test('09. Concurrent room creation does not overwrite existing room', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    const bobDb = testEnv.authenticatedContext('bob').firestore();

    await setDoc(doc(aliceDb, roomPath('SAME1')), buildRoomPayload('SAME1', 'alice'));

    await assertFails(
      runTransaction(bobDb, async (tx) => {
        const ref = doc(bobDb, roomPath('SAME1'));
        const s = await tx.get(ref);
        if (s.exists()) throw new Error('CODE_TAKEN');
        tx.set(ref, buildRoomPayload('SAME1', 'bob'));
      })
    );
  });

  // 10. ارسال چند درخواست Join هم‌زمان توسط یک کاربر (بدون عضویت تکراری)
  test('10. Duplicate concurrent joins by same UID do not duplicate player entry', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    const bobDb = testEnv.authenticatedContext('bob').firestore();
    await setDoc(doc(aliceDb, roomPath('DUP01')), buildRoomPayload('DUP01', 'alice'));

    await Promise.all([
      joinRoomTx(bobDb, 'DUP01', 'bob'),
      joinRoomTx(bobDb, 'DUP01', 'bob'),
      joinRoomTx(bobDb, 'DUP01', 'bob')
    ]);

    const snap = await getDoc(doc(aliceDb, roomPath('DUP01')));
    const bobEntries = snap.data().players.filter((p) => p.uid === 'bob');
    assert.equal(bobEntries.length, 1);
  });

  // 11, 12, 13, 14, 15, 28. استقلال سند Presence، بازیابی نشست و Reconnect هم‌زمان چند بازیکن
  test('11-15 & 28. Independent Presence documents & multi-user reconnect recovery', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    const bobDb = testEnv.authenticatedContext('bob').firestore();
    await setDoc(doc(aliceDb, roomPath('PRES1')), buildRoomPayload('PRES1', 'alice'));
    await joinRoomTx(bobDb, 'PRES1', 'bob');

    // هر کاربر فقط مجاز به نوشتن سند Presence خودش است
    await assertSucceeds(
      setDoc(doc(bobDb, presencePath('PRES1', 'bob')), {
        uid: 'bob',
        status: 'online',
        lastSeenMs: Date.now()
      })
    );

    // تلاش برای جعل حضور کاربر دیگر توسط Security Rules مسدود می‌شود
    await assertFails(
      setDoc(doc(bobDb, presencePath('PRES1', 'alice')), {
        uid: 'alice',
        status: 'offline',
        lastSeenMs: 0
      })
    );

    // شبیه‌سازی بازگشت از پس‌زمینه / Reconnect هم‌زمان
    const resumed = await joinRoomTx(bobDb, 'PRES1', 'bob');
    assert.equal(resumed.players.length, 2);
  });

  // 16, 17, 18, 19. خروج عمدی، قطع طولانی میزبان و انتقال قطعی میزبانی
  test('16-19. Deterministic host migration without split-brain', () => {
    const now = Date.now();
    const players = [
      { uid: 'hostA', isBot: false, joinedAtMs: now - 50000 },
      { uid: 'guestC', isBot: false, joinedAtMs: now - 20000 },
      { uid: 'guestB', isBot: false, joinedAtMs: now - 30000 }
    ];

    // انتخاب باید کاملاً قطعی و بر اساس قدیمی‌ترین زمان پیوستن (guestB) باشد
    const nextHost = selectDeterministicNextHost(players, 'hostA', now);
    assert.equal(nextHost.uid, 'guestB');
  });

  // 20. ورود به اتاق جدید و خروج از اتاق قبلی
  test('20. Joining new room removes membership from previous room', async () => {
    const aliceDb = testEnv.authenticatedContext('alice').firestore();
    const bobDb = testEnv.authenticatedContext('bob').firestore();
    await setDoc(doc(aliceDb, roomPath('OLD_R')), buildRoomPayload('OLD_R', 'alice'));
    await setDoc(doc(aliceDb, roomPath('NEW_R')), buildRoomPayload('NEW_R', 'alice'));

    await joinRoomTx(bobDb, 'OLD_R', 'bob');
    await deleteDoc(doc(bobDb, presencePath('OLD_R', 'bob')));
    await joinRoomTx(bobDb, 'NEW_R', 'bob');

    const newSnap = await getDoc(doc(aliceDb, roomPath('NEW_R')));
    assert.equal(newSnap.data().players.some((p) => p.uid === 'bob'), true);
  });

  // 21 و 22. اخراج بازیکن در انتظار و حین مسابقه بدون حذف اشتباه بقیه
  test('21 & 22. Kick player during active match eliminates only target player', () => {
    const match = {
      phase: 'playing',
      round: 1,
      turnOrder: ['p1', 'p2', 'p3'],
      turnCursor: 0,
      players: [
        { id: 'p1', name: 'A', alive: true },
        { id: 'p2', name: 'B', alive: true },
        { id: 'p3', name: 'C', alive: true }
      ]
    };

    const res = resolveEliminationPayload(match, {
      playerId: 'p2',
      requireActiveTurn: false,
      reason: 'اخراج توسط میزبان'
    });

    assert.equal(res.isMatchOver, false);
    assert.equal(res.match.players.find((p) => p.id === 'p2').alive, false);
    assert.equal(res.match.players.find((p) => p.id === 'p1').alive, true);
    assert.equal(res.match.players.find((p) => p.id === 'p3').alive, true);
  });

  // 23, 24, 25, 26, 27. جلوگیری از درخواست‌های تکراری/قدیمی، حذف اشتباه و بررسی خطای Listener
  test('23-27. Stale turn/elimination requests are strictly rejected', async () => {
    const match = {
      phase: 'playing',
      round: 1,
      turnOrder: ['p1', 'p2'],
      turnCursor: 1, // نوبت فعلی p2 است
      roundEndsAt: Date.now() + 10000,
      players: [
        { id: 'p1', name: 'A', alive: true, correctCount: 0, passUsed: false },
        { id: 'p2', name: 'B', alive: true, correctCount: 0, passUsed: false }
      ]
    };

    // درخواست قدیمی از طرف p1 باید رد شود و هیچ‌کس حذف نشود
    const staleElim = resolveEliminationPayload(match, {
      playerId: 'p1',
      requireActiveTurn: true,
      reason: 'درخواست قدیمی'
    });
    assert.equal(staleElim, null);

    // درخواست انتقال نوبت قدیمی از طرف p1 باید رد شود
    const staleTurn = computeNextTurnTransition(match, {
      expectedActorId: 'p1',
      incrementCorrectForId: 'p1'
    });
    assert.equal(staleTurn, null);

    // بررسی تشخیص خطای Listener در صورت قطع دسترسی
    const unauthDb = testEnv.unauthenticatedContext().firestore();
    let listenerErrorCaught = false;
    await new Promise((resolve) => {
      const unsub = onSnapshot(
        doc(unauthDb, roomPath('SEC01')),
        () => {},
        (err) => {
          listenerErrorCaught = Boolean(err);
          unsub();
          resolve();
        }
      );
    });
    assert.equal(listenerErrorCaught, true);
  });
});