/**
 * Firestore Admin SDK repository adapter for NSC-EDU-006 CULTURE BINGO (v0.3.0-dev).
 * Mirrors TRD Section 3 collections and transaction guarantees:
 *  - instructorAllowlist/{uid}
 *  - joinCodes/{code}
 *  - sessions/{sid}
 *  - sessions/{sid}/private/content   (server-only frozen pack snapshot + answers)
 *  - sessions/{sid}/participants/{uid}
 *  - sessions/{sid}/rounds/{rid}
 *  - sessions/{sid}/rounds/{rid}/submissions/{uid}  (1-per-uid immutable doc, zero session hotspot)
 *  - sessions/{sid}/rounds/{rid}/results/aggregate
 *  - sessions/{sid}/practice/{uid}
 *  - sessions/{sid}/events/{eventId}
 */
import { randomInt, randomUUID } from 'node:crypto';
import { ROUND_DURATION_DEFAULT_SEC, ROUND_DURATION_MIN_SEC, ROUND_DURATION_MAX_SEC } from './round-settings.mjs';
import { bingoLines, shuffle, GameError, id, keyHash, buildPracticeSummary, discloseRoundAggregate, publicSourcesOf, publicReportOf } from './game.mjs';

const fail = (code, msg, status = 409) => {
  throw new GameError(code, msg, status);
};
const validInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const publicTile = t => ({ id: t.id, label: t.label });
const CLOSE_CLAIM_MS = 3000;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const claimConflict = e => [5, 9, 10, 'NOT_FOUND', 'FAILED_PRECONDITION', 'ABORTED'].includes(e?.code);

export class FirestoreGameRepository {
  constructor({ db, packs, clock = Date.now, maxPlayers = 100, ttlMs = 4 * 60 * 60 * 1000 }) {
    if (!db || typeof db.collection !== 'function' || typeof db.runTransaction !== 'function') {
      throw new Error('Firestore Admin db instance is required.');
    }
    this.db = db;
    this.clock = clock;
    this.packs = new Map(packs.map(p => [p.packId, p]));
    this.maxPlayers = maxPlayers;
    this.ttlMs = ttlMs;
    // Serialize only admission transactions for a code on this Node instance.
    // Firestore transactions remain authoritative across processes.
    this.joinQueues = new Map();
    // Coalesce simultaneous automatic deadline reads and closing per session on this process.
    // Cross-process claim reduces contention; the close transaction remains authoritative.
    this.expiryFlights = new Map();
    this.maxQueuedJoins = Math.max(200, maxPlayers * 2);
  }

  _allowlistRef(uid) {
    return this.db.collection('instructorAllowlist').doc(uid);
  }
  _joinCodeRef(code) {
    return this.db.collection('joinCodes').doc(code);
  }
  _sessionRef(sid) {
    return this.db.collection('sessions').doc(sid);
  }
  _privateContentRef(sid) {
    return this._sessionRef(sid).collection('private').doc('content');
  }
  _participantsCol(sid) {
    return this._sessionRef(sid).collection('participants');
  }
  _participantRef(sid, uid) {
    return this._participantsCol(sid).doc(uid);
  }
  _roundsCol(sid) {
    return this._sessionRef(sid).collection('rounds');
  }
  _roundRef(sid, rid) {
    return this._roundsCol(sid).doc(rid);
  }
  _submissionsCol(sid, rid) {
    return this._roundRef(sid, rid).collection('submissions');
  }
  _submissionRef(sid, rid, uid) {
    return this._submissionsCol(sid, rid).doc(uid);
  }
  _aggregateRef(sid, rid) {
    return this._roundRef(sid, rid).collection('results').doc('aggregate');
  }
  _practiceCol(sid) {
    return this._sessionRef(sid).collection('practice');
  }
  _practiceRef(sid, uid) {
    return this._practiceCol(sid).doc(uid);
  }
  _eventRef(sid, eventId) {
    return this._sessionRef(sid).collection('events').doc(eventId);
  }

  async isInstructorAllowed(uid) {
    const snap = await this._allowlistRef(uid).get();
    return Boolean(snap.exists && snap.data()?.enabled === true);
  }

  async setInstructorAllowlist(uid, { enabled = true, role = 'instructor' } = {}) {
    await this._allowlistRef(uid).set({ enabled: Boolean(enabled), role, createdAt: this.clock() });
  }

  listPacks() {
    return [...this.packs.values()].map(p => ({
      id: p.packId,
      title: p.title,
      version: p.version,
      roundCount: p.rounds.length,
      audience: p.audience,
      draft: true,
      ...publicReportOf(p),
    }));
  }

  async listHostSessions(ownerUid) {
    const now = this.clock();
    const snap = await this.db.collection('sessions').where('ownerUid', '==', ownerUid).get();
    return snap.docs
      .map(d => d.data())
      .filter(s => s && s.status !== 'CANCELLED' && s.expiresAt > now)
      .map(s => ({
        sid: s.sid,
        code: s.code,
        title: s.packMeta.title,
        phase: s.status,
        participants: s.rosterCount,
        createdAt: s.createdAt,
      }))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async createSession(ownerUid, { packId, packVersion, roundCount = 8, durationSec = ROUND_DURATION_DEFAULT_SEC, manualClose = false } = {}) {
    const pack = this.packs.get(packId);
    if (pack && packVersion !== undefined && packVersion !== pack.version) fail('PACK_VERSION_CHANGED', '콘텐츠 판본이 변경되었습니다. 최신 목록을 확인해 주세요.', 409);
    if (!pack || !validInt(roundCount, 5, pack.rounds.length) || !validInt(durationSec, ROUND_DURATION_MIN_SEC, ROUND_DURATION_MAX_SEC) || typeof manualClose !== 'boolean') {
      fail('BAD_SETTINGS', '팩 또는 설정 오류', 400);
    }

    const frozenPack = structuredClone(pack);
    const packHash = keyHash(frozenPack);
    const now = this.clock();
    const sid = id();

    for (let attempt = 0; attempt < 8; attempt++) {
      const code = String(randomInt(100000, 1000000));
      const reserved = await this.db.runTransaction(async tx => {
        const codeSnap = await tx.get(this._joinCodeRef(code));
        if (codeSnap.exists && codeSnap.data().expiresAt > now) {
          return false;
        }
        const sessionDoc = {
          sid,
          code,
          ownerUid,
          status: 'LOBBY',
          stateRevision: 1,
          packId: frozenPack.packId,
          packVersion: frozenPack.version,
          packHash,
          packMeta: {
            id: frozenPack.packId,
            title: frozenPack.title,
            version: frozenPack.version,
            draft: true,
            ...publicReportOf(frozenPack),
          },
          settings: { roundCount, durationSec, manualClose },
          currentRoundId: null,
          currentRoundIndex: -1,
          rosterCount: 0,
          createdAt: now,
          expiresAt: now + this.ttlMs,
        };
        tx.set(this._joinCodeRef(code), { sessionId: sid, expiresAt: sessionDoc.expiresAt });
        tx.set(this._sessionRef(sid), sessionDoc);
        tx.set(this._privateContentRef(sid), { pack: frozenPack, packHash, createdAt: now });
        tx.set(this._eventRef(sid, id()), {
          command: 'create',
          actorRole: 'host',
          at: now,
          revision: 1,
          outcome: 'ok',
        });
        return sessionDoc;
      });
      if (reserved) {
        return this.getPublicState(sid, ownerUid);
      }
    }
    fail('CAPACITY', '참가코드 생성에 실패했습니다. 다시 시도해 주세요.', 503);
  }

  async _queueJoin(code, work) {
    let queue = this.joinQueues.get(code);
    if (!queue) {
      queue = { tail: Promise.resolve(), pending: 0 };
      this.joinQueues.set(code, queue);
    }
    if (queue.pending >= this.maxQueuedJoins) {
      fail('JOIN_BUSY', '입장 요청이 많습니다. 잠시 후 같은 코드로 다시 시도해 주세요.', 503);
    }
    queue.pending++;
    const attempt = queue.tail.then(work);
    // A rejected request must not stall the next request; preserve its rejection for its caller.
    queue.tail = attempt.then(() => undefined, () => undefined);
    try {
      return await attempt;
    } catch (e) {
      if ([4, 10, 'DEADLINE_EXCEEDED', 'ABORTED'].includes(e?.code)) {
        fail('JOIN_BUSY', '입장 요청이 많습니다. 잠시 후 같은 코드로 다시 시도해 주세요.', 503);
      }
      throw e;
    } finally {
      if (--queue.pending === 0 && this.joinQueues.get(code) === queue) this.joinQueues.delete(code);
    }
  }

  async joinSession(code, guestUid) {
    if (!/^\d{6}$/.test(code ?? '')) fail('INVALID_CODE', '6자리 코드를 입력해 주세요.', 400);
    const sid = await this._queueJoin(code, () => this.db.runTransaction(async tx => {
      const now = this.clock();
      const codeSnap = await tx.get(this._joinCodeRef(code));
      if (!codeSnap.exists || codeSnap.data().expiresAt <= now) {
        fail('SESSION_NOT_FOUND', '참가코드를 확인해 주세요.', 404);
      }
      const targetSid = codeSnap.data().sessionId;
      const [sessionSnap, contentSnap, participantSnap] = await Promise.all([
        tx.get(this._sessionRef(targetSid)),
        tx.get(this._privateContentRef(targetSid)),
        tx.get(this._participantRef(targetSid, guestUid)),
      ]);
      if (!sessionSnap.exists || sessionSnap.data().expiresAt <= now) {
        fail('SESSION_NOT_FOUND', '세션이 없거나 만료되었습니다.', 404);
      }
      const s = sessionSnap.data();
      if (participantSnap.exists) {
        return targetSid;
      }
      if (s.status !== 'LOBBY') {
        fail('JOIN_CLOSED', '이미 시작되었습니다. 다음 세션을 이용해 주세요.', 409);
      }
      if (s.rosterCount >= this.maxPlayers) {
        fail('SESSION_FULL', '정원이 찼습니다.', 409);
      }
      const pack = contentSnap.data().pack;
      const nextCount = s.rosterCount + 1;
      tx.set(this._participantRef(targetSid, guestUid), {
        uid: guestUid,
        name: '초록별 ' + String(nextCount).padStart(2, '0'),
        boardTileIds: shuffle(pack.tiles.map(t => t.id)),
        markedTileIds: [],
        practiceTileId: null,
        joinedAt: now,
      });
      tx.update(this._sessionRef(targetSid), { rosterCount: nextCount });
      return targetSid;
    }));

    return this.getPublicState(sid, guestUid);
  }

  async _closeRoundInTx(tx, sid, s, roundSnap, contentPack, submissionsSnap) {
    if (s.status !== 'ROUND_OPEN' || !roundSnap.exists) return null;
    const r = roundSnap.data();
    const spec = contentPack.rounds[r.index];
    let recognized = 0;
    let pass = 0;
    let selected = 0;
    const counts = {};
    for (const doc of submissionsSnap.docs) {
      const x = doc.data();
      if (x.type === 'pass') {
        pass++;
        continue;
      }
      selected++;
      counts[x.tileId] = (counts[x.tileId] ?? 0) + 1;
      if (spec.acceptedTileIds.includes(x.tileId)) recognized++;
    }
    const now = this.clock();
    const agg = {
      roster: s.rosterCount,
      submitted: submissionsSnap.docs.length,
      selected,
      pass,
      absent: Math.max(0, s.rosterCount - submissionsSnap.docs.length),
      recognized,
      counts,
      bingoParticipants: null,
      resultHash: keyHash({ rid: r.rid, roster: s.rosterCount, submitted: submissionsSnap.docs.length, selected, pass, recognized, counts }),
      generatedAt: now,
    };
    const nextRev = s.stateRevision + 1;
    tx.update(this._roundRef(sid, r.rid), { closedAt: now, aggregateReady: true, closeClaim: null });
    tx.set(this._aggregateRef(sid, r.rid), agg);
    tx.update(this._sessionRef(sid), { status: 'ROUND_CLOSED', stateRevision: nextRev });
    return { agg, nextRev };
  }

  async expireRoundIfNeeded(sid) {
    // Share the entire precheck, not only the closing transaction. A large
    // synchronized poll must not issue 100 duplicate session/round lookups
    // before reaching the same transaction. No result is cached after the
    // flight completes; each new burst observes the current persisted state.
    const existing = this.expiryFlights.get(sid);
    if (existing) return existing;
    const flight = this._checkAndExpire(sid);
    this.expiryFlights.set(sid, flight);
    try {
      await flight;
    } finally {
      if (this.expiryFlights.get(sid) === flight) this.expiryFlights.delete(sid);
    }
  }

  async _checkAndExpire(sid) {
    const sessionSnap = await this._sessionRef(sid).get();
    if (!sessionSnap.exists) return;
    const s0 = sessionSnap.data();
    if (s0.expiresAt <= this.clock()) return;
    if (s0.status !== 'ROUND_OPEN' || !s0.currentRoundId) return;
    const roundSnap0 = await this._roundRef(sid, s0.currentRoundId).get();
    if (!roundSnap0.exists) return;
    const r0 = roundSnap0.data();
    if (r0.deadlineAt === null || this.clock() < r0.deadlineAt) return;

    // Elect one closer with a conditional write on the existing round doc.
    // This avoids two workers locking the same session while scanning answers.
    // It is advisory: submissions use the persisted deadline, and the final
    // transaction still validates every state/round condition before freezing.
    const roundRef = this._roundRef(sid, r0.rid);
    let snapshot = roundSnap0;
    const token = randomUUID();
    const started = Date.now();
    for (;;) {
      if (!snapshot.exists) return;
      const round = snapshot.data();
      const now = this.clock();
      if (round.closedAt != null || round.deadlineAt === null || now < round.deadlineAt) return;
      if (Date.now() - started > CLOSE_CLAIM_MS * 2) {
        fail('CLOSE_BUSY', '마감 처리 중입니다. 다시 시도해 주세요.', 503);
      }
      if (round.closeClaim?.deadlineAt === round.deadlineAt && round.closeClaim.until > now) {
        // Another worker is closing. Observe persisted close/extend or recover
        // after its lease expires. No result is synthesized before commit.
        await wait(75 + randomInt(40));
        const current = await this._sessionRef(sid).get();
        if (!current.exists || current.data().expiresAt <= this.clock() ||
            current.data().status !== 'ROUND_OPEN' || current.data().currentRoundId !== round.rid) return;
        snapshot = await roundRef.get();
        continue;
      }
      try {
        await roundRef.update({ closeClaim: { token, deadlineAt: round.deadlineAt, until: now + CLOSE_CLAIM_MS } },
          { lastUpdateTime: snapshot.updateTime });
        break;
      } catch (e) {
        if (!claimConflict(e)) throw e;
        snapshot = await roundRef.get();
      }
    }

    try {
      await this.db.runTransaction(async tx => {
        const [sSnap, rSnap] = await Promise.all([
          tx.get(this._sessionRef(sid)),
          tx.get(roundRef),
        ]);
        if (!sSnap.exists || !rSnap.exists) return;
        const s = sSnap.data();
        const r = rSnap.data();
        if (s.expiresAt <= this.clock() || s.status !== 'ROUND_OPEN' || s.currentRoundId !== r.rid) return;
        if (r.deadlineAt === null || this.clock() < r.deadlineAt) return;
        // A stale claim does not give an owner authority to accept responses.
        // The transaction alone determines the authoritative closed snapshot.
        const [cSnap, subsSnap] = await Promise.all([
          tx.get(this._privateContentRef(sid)),
          tx.get(this._submissionsCol(sid, r.rid)),
        ]);
        await this._closeRoundInTx(tx, sid, s, rSnap, cSnap.data().pack, subsSnap);
      });
    } finally {
      // On failure or cancellation, clear only our claim, never another
      // worker's. On process crash the short lease permits another worker.
      try {
        const latest = await roundRef.get();
        if (latest.exists && latest.data().closeClaim?.token === token) {
          await roundRef.update({closeClaim:null}, {lastUpdateTime:latest.updateTime});
        }
      } catch {
        // Safe recovery via lease expiry; do not mask the original failure.
      }
    }
  }

  async command(sid, hostUid, input) {
    await this.expireRoundIfNeeded(sid);
    const now = this.clock();

    await this.db.runTransaction(async tx => {
      const [sSnap, cSnap] = await Promise.all([
        tx.get(this._sessionRef(sid)),
        tx.get(this._privateContentRef(sid)),
      ]);
      if (!sSnap.exists || sSnap.data().expiresAt <= now) {
        fail('SESSION_NOT_FOUND', '세션이 없거나 만료되었습니다.', 404);
      }
      const s = sSnap.data();
      if (s.ownerUid !== hostUid) {
        fail('FORBIDDEN', '강사 권한이 필요합니다.', 403);
      }
      if (input?.action === 'closePractice' && s.status === 'FINISHED' && s.practiceSummary != null) {
        if (input.roundId && input.roundId !== s.currentRoundId) fail('STATE_CONFLICT', '라운드가 변경되었습니다.', 409);
        return; // committed snapshot is returned unchanged, even on retry with old revision
      }
      if (!input || input.expectedRevision !== s.stateRevision) {
        fail('STATE_CONFLICT', '게임 상태가 변경되었습니다. 새로고침해 주세요.', 409);
      }
      const { action } = input;
      const curRid = s.currentRoundId;
      if (input.roundId && input.roundId !== curRid) {
        fail('STATE_CONFLICT', '라운드가 변경되었습니다.', 409);
      }

      const contentPack = cSnap.data().pack;
      if (action === 'closePractice' && s.status === 'FINISHED') {
        // Each practice document is one member's last choice. Every practice
        // write also reads the session in its transaction, so closing the
        // session boundary serializes concurrent writes and this snapshot.
        const practiceSnap = await tx.get(this._practiceCol(sid));
        const practiceSummary = buildPracticeSummary(contentPack, practiceSnap.docs.map(d => d.data().tileId), s.rosterCount);
        const nextRev = s.stateRevision + 1;
        tx.update(this._sessionRef(sid), { practiceSummary, stateRevision: nextRev });
        tx.set(this._eventRef(sid, id()), { command: action, actorRole: 'host', at: now, revision: nextRev, outcome: 'ok' });
        return;
      }
      const rSnap = curRid ? await tx.get(this._roundRef(sid, curRid)) : null;
      const r = rSnap?.exists ? rSnap.data() : null;

      // Read extra docs BEFORE any writes (Firestore transaction requirement)
      let subsSnap = null;
      let partsSnap = null;
      let aggSnap = null;
      if (action === 'close' && s.status === 'ROUND_OPEN' && curRid) {
        subsSnap = await tx.get(this._submissionsCol(sid, curRid));
      } else if (action === 'reveal' && s.status === 'ROUND_CLOSED' && curRid) {
        [subsSnap, partsSnap, aggSnap] = await Promise.all([
          tx.get(this._submissionsCol(sid, curRid)),
          tx.get(this._participantsCol(sid)),
          tx.get(this._aggregateRef(sid, curRid)),
        ]);
      }

      // Now execute validated state transition writes
      if (action === 'start' && s.status === 'LOBBY') {
        if (s.rosterCount < 1) fail('NO_PLAYERS', '참가자가 필요합니다.', 409);
        const rid = id();
        const nextIndex = 0;
        const spec = contentPack.rounds[nextIndex];
        const nextRev = s.stateRevision + 1;
        tx.set(this._roundRef(sid, rid), {
          rid,
          index: nextIndex,
          scenario: spec.scenario,
          openedAt: now,
          deadlineAt: s.settings.manualClose ? null : now + s.settings.durationSec * 1000,
          closedAt: null,
          revealedAt: null,
          aggregateReady: false,
        });
        tx.update(this._sessionRef(sid), {
          status: 'ROUND_OPEN',
          currentRoundId: rid,
          currentRoundIndex: nextIndex,
          stateRevision: nextRev,
        });
        tx.set(this._eventRef(sid, id()), { command: action, actorRole: 'host', at: now, revision: nextRev, outcome: 'ok' });
        return;
      }

      if (action === 'extend' && s.status === 'ROUND_OPEN' && r && r.deadlineAt !== null) {
        const sec = input.seconds ?? 5;
        if (!validInt(sec, 1, 60)) fail('BAD_SETTINGS', '연장시간 오류', 400);
        const nextDeadline = Math.min(r.deadlineAt + sec * 1000, now + 60000);
        const nextRev = s.stateRevision + 1;
        tx.update(this._roundRef(sid, curRid), { deadlineAt: nextDeadline, closeClaim: null });
        tx.update(this._sessionRef(sid), { stateRevision: nextRev });
        tx.set(this._eventRef(sid, id()), { command: action, actorRole: 'host', at: now, revision: nextRev, outcome: 'ok' });
        return;
      }

      if (action === 'close' && s.status === 'ROUND_OPEN' && r) {
        const res = await this._closeRoundInTx(tx, sid, s, rSnap, contentPack, subsSnap);
        tx.set(this._eventRef(sid, id()), { command: action, actorRole: 'host', at: now, revision: res.nextRev, outcome: 'ok' });
        return;
      }

      if (action === 'reveal' && s.status === 'ROUND_CLOSED' && r && r.aggregateReady && aggSnap?.exists) {
        const spec = contentPack.rounds[r.index];
        const acceptedSet = new Set(spec.acceptedTileIds);
        const subMap = new Map(subsSnap.docs.map(d => [d.id, d.data()]));
        let bingoCount = 0;

        for (const pDoc of partsSnap.docs) {
          const p = pDoc.data();
          const marks = new Set(p.markedTileIds || []);
          const sub = subMap.get(p.uid);
          let changed = false;
          if (sub && sub.type === 'select' && acceptedSet.has(sub.tileId) && !marks.has(sub.tileId)) {
            marks.add(sub.tileId);
            changed = true;
          }
          if (bingoLines(p.boardTileIds, marks).length > 0) bingoCount++;
          if (changed) {
            tx.update(this._participantRef(sid, p.uid), { markedTileIds: [...marks] });
          }
        }

        const nextRev = s.stateRevision + 1;
        tx.update(this._aggregateRef(sid, curRid), {
          bingoParticipants: s.rosterCount >= 3 ? bingoCount : null,
        });
        tx.update(this._roundRef(sid, curRid), { revealedAt: now });
        tx.update(this._sessionRef(sid), { status: 'ROUND_REVEALED', stateRevision: nextRev });
        tx.set(this._eventRef(sid, id()), { command: action, actorRole: 'host', at: now, revision: nextRev, outcome: 'ok' });
        return;
      }

      if (action === 'next' && s.status === 'ROUND_REVEALED' && s.currentRoundIndex + 1 < s.settings.roundCount) {
        const nextIndex = s.currentRoundIndex + 1;
        const spec = contentPack.rounds[nextIndex];
        const rid = id();
        const nextRev = s.stateRevision + 1;
        tx.set(this._roundRef(sid, rid), {
          rid,
          index: nextIndex,
          scenario: spec.scenario,
          openedAt: now,
          deadlineAt: s.settings.manualClose ? null : now + s.settings.durationSec * 1000,
          closedAt: null,
          revealedAt: null,
          aggregateReady: false,
        });
        tx.update(this._sessionRef(sid), {
          status: 'ROUND_OPEN',
          currentRoundId: rid,
          currentRoundIndex: nextIndex,
          stateRevision: nextRev,
        });
        tx.set(this._eventRef(sid, id()), { command: action, actorRole: 'host', at: now, revision: nextRev, outcome: 'ok' });
        return;
      }

      if (action === 'finish' && s.status === 'ROUND_REVEALED') {
        const nextRev = s.stateRevision + 1;
        tx.update(this._sessionRef(sid), { status: 'FINISHED', stateRevision: nextRev, finishedAt: now });
        tx.set(this._eventRef(sid, id()), { command: action, actorRole: 'host', at: now, revision: nextRev, outcome: 'ok' });
        return;
      }

      if (action === 'cancel' && !['FINISHED', 'CANCELLED'].includes(s.status)) {
        const nextRev = s.stateRevision + 1;
        tx.update(this._sessionRef(sid), { status: 'CANCELLED', stateRevision: nextRev, cancelledAt: now });
        tx.set(this._eventRef(sid, id()), { command: action, actorRole: 'host', at: now, revision: nextRev, outcome: 'ok' });
        return;
      }

      fail('BAD_STATE', '현재 단계에서는 이 조작을 할 수 없습니다.', 409);
    });

    return this.getPublicState(sid, hostUid);
  }

  async submit(sid, rid, guestUid, input) {
    if (!input || !['pass', 'select'].includes(input.type) || typeof input.idempotencyKey !== 'string' || input.idempotencyKey.length < 8 || input.idempotencyKey.length > 100) {
      fail('INVALID_REQUEST', '요청 형식 오류', 400);
    }
    const tileId = input.type === 'select' ? input.tileId : null;
    if (input.type === 'pass' && input.tileId != null) {
      fail('INVALID_REQUEST', '패스에 타일을 지정할 수 없습니다.', 400);
    }

    await this.expireRoundIfNeeded(sid);

    return this.db.runTransaction(async tx => {
      const now = this.clock();
      const [sSnap, pSnap, rSnap, subSnap] = await Promise.all([
        tx.get(this._sessionRef(sid)),
        tx.get(this._participantRef(sid, guestUid)),
        tx.get(this._roundRef(sid, rid)),
        tx.get(this._submissionRef(sid, rid, guestUid)),
      ]);
      if (!sSnap.exists || sSnap.data().expiresAt <= now) {
        fail('SESSION_NOT_FOUND', '세션이 없거나 만료되었습니다.', 404);
      }
      if (!pSnap.exists) {
        fail('NOT_MEMBER', '참가코드로 입장해 주세요.', 403);
      }
      if (!rSnap.exists) {
        fail('ROUND_NOT_FOUND', '라운드 없음', 404);
      }

      if (subSnap.exists) {
        const old = subSnap.data();
        if (old.key === input.idempotencyKey && old.type === input.type && old.tileId === tileId) {
          return old;
        }
        fail('ALREADY_SUBMITTED', '이미 제출되었습니다.', 409);
      }

      const s = sSnap.data();
      const r = rSnap.data();
      const p = pSnap.data();
      if (s.status !== 'ROUND_OPEN' || s.currentRoundId !== rid || (r.deadlineAt !== null && now >= r.deadlineAt)) {
        fail('ROUND_CLOSED', '응답 시간이 종료되었습니다.', 409);
      }
      if (input.type === 'select' && (!p.boardTileIds.includes(tileId) || (p.markedTileIds || []).includes(tileId))) {
        fail('INVALID_TILE', '선택할 수 없는 칸입니다.', 400);
      }

      const rec = {
        uid: guestUid,
        key: input.idempotencyKey,
        type: input.type,
        tileId,
        receivedAt: now,
      };
      // Write ONLY to per-uid submission doc (no write to sessions/{sid} -> avoids hotspot contention)
      tx.set(this._submissionRef(sid, rid, guestUid), rec);
      return rec;
    });
  }

  async practice(sid, guestUid, tileId) {
    const now = this.clock();
    return this.db.runTransaction(async tx => {
      const [sSnap, pSnap] = await Promise.all([
        tx.get(this._sessionRef(sid)),
        tx.get(this._participantRef(sid, guestUid)),
      ]);
      if (!sSnap.exists || sSnap.data().expiresAt <= now) {
        fail('SESSION_NOT_FOUND', '세션이 없거나 만료되었습니다.', 404);
      }
      if (!pSnap.exists) {
        fail('NOT_MEMBER', '참가코드로 입장해 주세요.', 403);
      }
      const s = sSnap.data();
      const p = pSnap.data();
      if (s.status !== 'FINISHED' || !p.boardTileIds.includes(tileId)) {
        fail('BAD_STATE', '게임 종료 후 행동을 선택할 수 있습니다.', 409);
      }
      if (s.practiceSummary != null) fail('PRACTICE_CLOSED', '실천 선택이 마감되었습니다.', 409);
      tx.update(this._participantRef(sid, guestUid), { practiceTileId: tileId });
      tx.set(this._practiceRef(sid, guestUid), { tileId, selectedAt: now });
      return tileId;
    });
  }

  async getSessionForQr(sid, hostUid) {
    const now = this.clock();
    const sSnap = await this._sessionRef(sid).get();
    if (!sSnap.exists || sSnap.data().expiresAt <= now) {
      fail('SESSION_NOT_FOUND', '세션이 없거나 만료되었습니다.', 404);
    }
    const s = sSnap.data();
    if (s.ownerUid !== hostUid) {
      fail('FORBIDDEN', '강사 권한이 필요합니다.', 403);
    }
    return { sid: s.sid, code: s.code };
  }

  // ---- Read-only projector capability (v0.5.11-dev) -------------------------
  // Stored server-only as projectorCapabilities/{sha256(token)}; the raw token is
  // never written. Firestore rules stay deny-all for browsers.
  _projectorCapRef(tokenHash) {
    return this.db.collection('projectorCapabilities').doc(tokenHash);
  }

  async issueProjectorCapability(sid, hostUid, tokenHash) {
    if (!/^[a-f0-9]{64}$/.test(String(tokenHash))) fail('INVALID_REQUEST', '요청 형식 오류', 400);
    const now = this.clock();
    const sSnap = await this._sessionRef(sid).get();
    if (!sSnap.exists || sSnap.data().expiresAt <= now) fail('SESSION_NOT_FOUND', '세션이 없거나 만료되었습니다.', 404);
    const s = sSnap.data();
    if (s.ownerUid !== hostUid) fail('FORBIDDEN', '강사 권한이 필요합니다.', 403);
    if (s.status === 'CANCELLED') fail('BAD_STATE', '종료된 세션입니다.', 409);
    const existing = await this.db.collection('projectorCapabilities').where('sid', '==', sid).get();
    const live = existing.docs.map(d => ({ id: d.id, ...d.data() }))
      .filter(c => !c.revokedAt && c.expiresAt > now).sort((a, b) => a.createdAt - b.createdAt);
    while (live.length >= 3) { const old = live.shift(); await this._projectorCapRef(old.id).update({ revokedAt: now }); }
    const expiresAt = Math.min(s.expiresAt, now + 4 * 60 * 60 * 1000);
    await this._projectorCapRef(tokenHash).set({ sid, ownerUid: hostUid, createdAt: now, expiresAt, revokedAt: null });
    return { expiresAt };
  }

  async revokeProjectorCapabilities(sid, hostUid) {
    const now = this.clock();
    const sSnap = await this._sessionRef(sid).get();
    if (!sSnap.exists) fail('SESSION_NOT_FOUND', '세션이 없거나 만료되었습니다.', 404);
    if (sSnap.data().ownerUid !== hostUid) fail('FORBIDDEN', '강사 권한이 필요합니다.', 403);
    const existing = await this.db.collection('projectorCapabilities').where('sid', '==', sid).get();
    let revoked = 0;
    for (const d of existing.docs) { const c = d.data(); if (!c.revokedAt && c.expiresAt > now) { await this._projectorCapRef(d.id).update({ revokedAt: now }); revoked++; } }
    const pairs = await this.db.collection('projectorPairs').where('sid', '==', sid).get();
    for (const d of pairs.docs) if (!d.data().usedAt) await this.db.collection('projectorPairs').doc(d.id).update({ usedAt: now });
    return revoked;
  }

  // 6-digit pairing code, stored server-only as projectorPairs/{sha256(code)}; single use, 10 minutes.
  async issueProjectorPairCode(sid, hostUid, codeHash) {
    if (!/^[a-f0-9]{64}$/.test(String(codeHash))) fail('INVALID_REQUEST', '요청 형식 오류', 400);
    const now = this.clock();
    const sSnap = await this._sessionRef(sid).get();
    if (!sSnap.exists || sSnap.data().expiresAt <= now) fail('SESSION_NOT_FOUND', '세션이 없거나 만료되었습니다.', 404);
    if (sSnap.data().ownerUid !== hostUid) fail('FORBIDDEN', '강사 권한이 필요합니다.', 403);
    const ref = this.db.collection('projectorPairs').doc(codeHash);
    return this.db.runTransaction(async tx => {
      const cur = await tx.get(ref);
      if (cur.exists && !cur.data().usedAt && cur.data().expiresAt > now) return { collision: true };
      const expiresAt = now + 10 * 60 * 1000;
      tx.set(ref, { sid, ownerUid: hostUid, createdAt: now, expiresAt, usedAt: null });
      return { collision: false, expiresAt };
    });
  }

  async redeemProjectorPairCode(codeHash, tokenHash) {
    const now = this.clock();
    const ref = this.db.collection('projectorPairs').doc(codeHash);
    const pair = await this.db.runTransaction(async tx => {
      const cur = await tx.get(ref);
      const d = cur.exists ? cur.data() : null;
      if (!d || d.usedAt || d.expiresAt <= now) fail('PAIR_CODE_INVALID', '연결 코드가 맞지 않거나 만료되었어요. 강사 화면의 새 코드를 확인해 주세요.', 404);
      tx.update(ref, { usedAt: now });
      return d;
    });
    return this.issueProjectorCapability(pair.sid, pair.ownerUid, tokenHash);
  }

  async resolveProjectorCapability(tokenHash) {
    if (!/^[a-f0-9]{64}$/.test(String(tokenHash))) fail('UNAUTHENTICATED', '프로젝터 링크가 만료되었습니다.', 401);
    const snap = await this._projectorCapRef(tokenHash).get();
    const c = snap.exists ? snap.data() : null;
    if (!c || c.revokedAt || c.expiresAt <= this.clock()) fail('UNAUTHENTICATED', '프로젝터 링크가 만료되었습니다.', 401);
    return { sid: c.sid };
  }

  // Same allowlist as MemoryGame.projectorState: no names, boards, receipts,
  // owner/actor ids, session id, real round id, or answers before reveal.
  async getProjectorState(sid) {
    await this.expireRoundIfNeeded(sid);
    const now = this.clock();
    const [sSnap, cSnap] = await Promise.all([this._sessionRef(sid).get(), this._privateContentRef(sid).get()]);
    if (!sSnap.exists || sSnap.data().expiresAt <= now) fail('SESSION_NOT_FOUND', '세션이 없거나 만료되었습니다.', 404);
    const s = sSnap.data(), pack = cSnap.data().pack;
    let r = null, agg = null, submittedCount = 0;
    if (s.currentRoundId) {
      const frozen = ['ROUND_CLOSED', 'ROUND_REVEALED', 'FINISHED'].includes(s.status);
      const [rSnap, second] = await Promise.all([
        this._roundRef(sid, s.currentRoundId).get(),
        frozen ? this._aggregateRef(sid, s.currentRoundId).get() : this._submissionsCol(sid, s.currentRoundId).count().get(),
      ]);
      if (rSnap.exists) {
        r = rSnap.data();
        if (frozen) { if (second.exists) { agg = second.data(); submittedCount = agg.submitted; } }
        else submittedCount = second.data().count;
      }
    }
    const spec = r ? pack.rounds[r.index] : null;
    const unlocked = Boolean(r && r.revealedAt !== null && r.revealedAt !== undefined && ['ROUND_REVEALED', 'FINISHED'].includes(s.status) && agg);
    const out = {
      sid: 'projector', role: 'projector', code: s.status === 'LOBBY' ? s.code : '', phase: s.status, revision: s.stateRevision, serverNow: now,
      pack: { id: s.packMeta.id, title: s.packMeta.title, version: s.packMeta.version, draft: true, ...(s.packMeta.publicReport === true ? { publicReport: true } : {}) },
      settings: { roundCount: s.settings.roundCount, durationSec: s.settings.durationSec, manualClose: s.settings.manualClose },
      participants: s.rosterCount,
      round: r ? { rid: 'round-' + (r.index + 1), index: r.index + 1, deadlineAt: r.deadlineAt, scenario: spec.scenario, submittedCount } : null,
    };
    if (unlocked) {
      out.round.reveal = {
        accepted: spec.acceptedTileIds.map(tid => pack.tiles.find(x => x.id === tid)).map(t => ({ id: t.id, label: t.label, principleRefs: t.principleRefs, attributeRefs: t.attributeRefs })),
        explanation: spec.explanation, sourceRefs: spec.sourceRefs, ...publicSourcesOf(spec), aggregate: discloseRoundAggregate(agg),
        bingoParticipants: s.rosterCount >= 3 ? agg.bingoParticipants : null,
      };
    }
    if (s.status === 'FINISHED') { out.practiceCollection = s.practiceSummary != null ? 'closed' : 'open'; if (s.practiceSummary != null) out.practiceSummary = s.practiceSummary; }
    return out;
  }

  async getPublicState(sid, actorUid) {
    await this.expireRoundIfNeeded(sid);
    const now = this.clock();
    const [sSnap, cSnap, pSnap] = await Promise.all([
      this._sessionRef(sid).get(),
      this._privateContentRef(sid).get(),
      this._participantRef(sid, actorUid).get(),
    ]);
    if (!sSnap.exists || sSnap.data().expiresAt <= now) {
      fail('SESSION_NOT_FOUND', '세션이 없거나 만료되었습니다.', 404);
    }
    const s = sSnap.data();
    const host = s.ownerUid === actorUid;
    const p = pSnap.exists ? pSnap.data() : null;
    if (!host && !p) {
      fail('FORBIDDEN', '참여 세션이 아닙니다.', 403);
    }

    const pack = cSnap.data().pack;
    let r = null;
    let submittedCount = 0;
    let agg = null;
    let receipt = null;

    if (s.currentRoundId) {
      const rid = s.currentRoundId;
      const frozen = ['ROUND_CLOSED', 'ROUND_REVEALED', 'FINISHED'].includes(s.status);
      // Server-side exact COUNT while live; after close use the immutable tally.
      // Full submission documents remain available to close and reveal transactions.
      // Only the calling learner's own receipt is retrieved on the state path.
      const reads = [
        this._roundRef(sid, rid).get(),
        frozen ? this._aggregateRef(sid, rid).get() : this._submissionsCol(sid, rid).count().get(),
        p ? this._submissionRef(sid, rid, actorUid).get() : Promise.resolve(null),
      ];
      const [rSnap, countOrAggregate, mySubSnap] = await Promise.all(reads);
      if (rSnap.exists) {
        r = rSnap.data();
        if (frozen) {
          if (countOrAggregate.exists) {
            agg = countOrAggregate.data();
            submittedCount = agg.submitted;
          } else {
            // Defensive compatibility with an incomplete legacy snapshot.
            // Do not fabricate a tally or expose answers without the aggregate.
            submittedCount = (await this._submissionsCol(sid, rid).count().get()).data().count;
          }
        } else {
          submittedCount = countOrAggregate.data().count;
        }
        if (mySubSnap?.exists) receipt = mySubSnap.data();
      }
    }

    const spec = r ? pack.rounds[r.index] : null;
    const unlocked = Boolean(r && r.revealedAt !== null && r.revealedAt !== undefined && ['ROUND_REVEALED', 'FINISHED'].includes(s.status) && agg);

    const out = {
      sid: s.sid,
      role: host ? 'host' : 'guest',
      code: s.code,
      phase: s.status,
      revision: s.stateRevision,
      serverNow: this.clock(),
      pack: s.packMeta,
      settings: s.settings,
      participants: s.rosterCount,
      round: r
        ? {
            rid: r.rid,
            index: r.index + 1,
            deadlineAt: r.deadlineAt,
            scenario: spec.scenario,
            submittedCount,
          }
        : null,
    };

    if (s.status === 'FINISHED') {
      out.practiceCollection = s.practiceSummary != null ? 'closed' : 'open';
      if (host && s.practiceSummary != null) out.practiceSummary = s.practiceSummary;
    }

    if (unlocked) {
      out.round.reveal = {
        accepted: spec.acceptedTileIds
          .map(tid => pack.tiles.find(x => x.id === tid))
          .map(t => ({
            id: t.id,
            label: t.label,
            principleRefs: t.principleRefs,
            attributeRefs: t.attributeRefs,
            sourceRef: t.sourceRef,
          })),
        explanation: spec.explanation,
        sourceRefs: spec.sourceRefs,
        ...publicSourcesOf(spec),
        aggregate: discloseRoundAggregate(agg),
        bingoParticipants: s.rosterCount >= 3 ? agg.bingoParticipants : null,
      };
    }

    if (p) {
      const marksSet = new Set(p.markedTileIds || []);
      out.me = {
        name: p.name,
        board: p.boardTileIds.map(tid => publicTile(pack.tiles.find(x => x.id === tid))),
        marked: [...marksSet],
        lines: bingoLines(p.boardTileIds, marksSet),
        practice: p.practiceTileId ?? null,
        receipt: receipt ? { type: receipt.type, tileId: receipt.tileId, receivedAt: receipt.receivedAt } : null,
      };
      if (unlocked && receipt) {
        out.me.recognized = receipt.type === 'select' && spec.acceptedTileIds.includes(receipt.tileId);
      }
    }

    return out;
  }
}
