/**
 * CULTURE BINGO retention apply (v0.5.19-dev, Firestore Emulator only).
 *
 * Applies the development-default retention periods from
 * RETENTION_POLICY_v0.4.3-dev.md to a local, demo-* Firestore Emulator:
 *  - candidates are exactly what retention-preview.mjs judges eligible
 *    (FINISHED or CANCELLED with the access window closed, or an abandoned
 *    session: never finished, access closed and its anchor more than the
 *    participant window ago; known descendants only; no conflicting join-code alias);
 *  - participant data is removed once 7 days have passed since the anchor
 *    (finishedAt / cancelledAt when present, else createdAt, else expiresAt;
 *    see retentionAnchor in retention-preview.mjs). Until then a finished or
 *    cancelled candidate is held back as "withinParticipantWindow", an
 *    unfinished one as "expiredNonterminal";
 *  - children are deleted first, then the session root and (in the same
 *    transaction) its join code, only if the code still points to it;
 *  - afterwards projectorCapabilities/{hash} and projectorPairs/{hash} of a
 *    deleted session, and expired ones whose session no longer exists, are
 *    removed (each re-checked in a transaction);
 *  - an anonymous monthly aggregate is kept only when policy.keepAggregates
 *    is true (default false), holds counts only and expires after 90 days.
 *
 * Output is aggregate counts only. No session ID, join code, UID, name,
 * answer, choice, path or SDK error text is ever returned or logged.
 * The default mode is a dry run; deletion needs mode 'apply' (CLI --apply).
 */
import { pathToFileURL } from 'node:url';
import { FieldValue } from 'firebase-admin/firestore';
import {
  assertEmulatorConfig,
  assertLoopbackHostPort,
  assertNoLiveCloudCredentials,
  initEmulatorAdmin,
} from './firebase-emulator-guard.mjs';
import {
  previewRetentionInventory,
  retentionAnchor,
  listDescendantRefs,
  RETENTION_LIMITS,
  SESSION_METADATA_FIELDS,
} from './retention-preview.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
// Session/join-code/descendant caps are the preview's own; aggregates and projector records are this module's.
const LIMITS = Object.freeze({ ...RETENTION_LIMITS, aggregates: 100, projectorRecords: 1000 });
const PROJECTOR_COLLECTIONS = Object.freeze({ capabilities: 'projectorCapabilities', pairs: 'projectorPairs' });
const DELETE_CONCURRENCY = 20;
const CLOCK_SKEW_MS = 5 * 60 * 1000;
const AGGREGATE_COLLECTION = 'retentionAggregates';
const KINDS = Object.freeze(['sessions', 'private', 'participants', 'rounds', 'submissions', 'results', 'practice', 'events', 'joinCodes']);
const HELD_REASONS = Object.freeze([
  'active', 'notYetExpired', 'expiredNonterminal', 'malformed', 'withinParticipantWindow',
  'unknownDescendant', 'joinConflict', 'deferredByRunCap', 'changedBeforeDelete', 'childrenRemain',
]);
export const DEFAULT_RETENTION_POLICY = Object.freeze({ participantDataDays: 7, keepAggregates: false, aggregateDays: 90 });

const epochOK = n => Number.isSafeInteger(n) && n > 0;
const segmentOK = v => typeof v === 'string' && v.length > 0 && v.length <= 1500 && !v.includes('/');
const zero = keys => Object.fromEntries(keys.map(k => [k, 0]));
const fail = code => { throw Object.assign(new Error(code), { code, retentionApply: true }); };
const ownError = e => Boolean(e?.retentionApply || e?.retentionPreview);
const NOT_FOUND = e => e?.code === 5 || e?.code === 'NOT_FOUND';

function normalizePolicy(policy = {}) {
  if (!policy || typeof policy !== 'object' || Array.isArray(policy)) fail('INVALID_POLICY');
  for (const k of Object.keys(policy)) if (!(k in DEFAULT_RETENTION_POLICY)) fail('INVALID_POLICY');
  const p = { ...DEFAULT_RETENTION_POLICY, ...policy };
  // The accepted draft says "within 7 days"; a longer participant window is refused.
  if (!Number.isInteger(p.participantDataDays) || p.participantDataDays < 1 || p.participantDataDays > 7) fail('INVALID_POLICY');
  if (typeof p.keepAggregates !== 'boolean') fail('INVALID_POLICY');
  if (!Number.isInteger(p.aggregateDays) || p.aggregateDays < 1 || p.aggregateDays > 90) fail('INVALID_POLICY');
  return Object.freeze(p);
}

/**
 * Same emulator guard as retention-preview (FIREBASE_EMULATOR_MODE=1,
 * loopback FIRESTORE_EMULATOR_HOST, demo-* project, no cloud credentials),
 * plus the process environment the Admin SDK actually connects with.
 */
function assertGuards(guard) {
  if (!guard || typeof guard !== 'object') fail('GUARD_REQUIRED');
  const env = guard.env ?? process.env;
  const config = assertEmulatorConfig({ env, requireAuth: false, requireFirestore: true });
  assertNoLiveCloudCredentials(process.env);
  if (process.env.FIRESTORE_EMULATOR_HOST !== undefined) {
    assertLoopbackHostPort(process.env.FIRESTORE_EMULATOR_HOST, 'FIRESTORE_EMULATOR_HOST');
  }
  return config;
}

function assertDatabaseMatches(db, config) {
  if (!db || typeof db.collection !== 'function' || typeof db.runTransaction !== 'function' || typeof db.getAll !== 'function') fail('INVALID_DATABASE');
  let projectId;
  try { projectId = db.projectId; } catch { fail('INVALID_DATABASE'); }
  if (projectId !== config.projectId) fail('PROJECT_MISMATCH');
  if (!segmentOK(process.env.FIRESTORE_EMULATOR_HOST ?? '')) fail('EMULATOR_HOST_REQUIRED');
}

async function scan(db, name, fields, cap) {
  const snap = await db.collection(name).select(...fields).limit(cap + 1).get();
  if (!Array.isArray(snap.docs) || snap.docs.length > cap) fail('INVENTORY_LIMIT');
  return snap.docs.map(d => ({ ...d.data(), id: d.id }));
}

const metaOf = s => Object.fromEntries(SESSION_METADATA_FIELDS.map(k => [k, s[k]]));

const previewOne = (s, joinCodes, descendants, now, policy) => previewRetentionInventory({
  sessions: [{ ...metaOf(s), id: s.id, descendants }],
  joinCodes,
}, { now, abandonedAfterMs: policy.participantDataDays * DAY_MS });

function heldReason(classification) {
  for (const k of ['active', 'notYetExpired', 'expiredNonterminal', 'malformed', 'unknownDescendant', 'joinConflict']) {
    if (classification[k] > 0) return k;
  }
  return 'malformed';
}

function aggregateSlot(anchor, policy) {
  const d = new Date(anchor);
  const monthStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  return { id: new Date(monthStart).toISOString().slice(0, 7), keepUntil: monthStart + policy.aggregateDays * DAY_MS };
}

async function deleteChildren(db, paths, tally) {
  // Deepest documents first (submissions/results before rounds, all before the root).
  const byDepth = new Map();
  for (const child of paths) {
    const depth = child.path.split('/').length;
    if (!byDepth.has(depth)) byDepth.set(depth, []);
    byDepth.get(depth).push(child);
  }
  for (const depth of [...byDepth.keys()].sort((a, b) => b - a)) {
    const group = byDepth.get(depth);
    for (let i = 0; i < group.length; i += DELETE_CONCURRENCY) {
      await Promise.all(group.slice(i, i + DELETE_CONCURRENCY).map(async ({ path, kind }) => {
        try {
          await db.doc(path).delete({ exists: true });
          tally.deleted[kind]++;
        } catch (e) {
          if (!NOT_FOUND(e)) throw e;
          tally.alreadyAbsent++;
        }
      }));
    }
  }
}

async function hasChildren(ref) {
  for (const col of await ref.listCollections()) {
    if ((await col.listDocuments()).length > 0) return true;
  }
  return false;
}

// The root must still carry exactly the metadata the plan was made from
// (status, code, expiry and anchor unchanged). A revived or reused session differs.
const sameMeta = (snap, a, now) => {
  if (!snap?.exists) return false;
  const d = snap.data();
  return d.sid === a.sid && d.code === a.code && d.status === a.status && d.expiresAt === a.expiresAt &&
    epochOK(d.expiresAt) && d.expiresAt <= now && retentionAnchor(d) === a.anchor;
};

/**
 * Projector records hold only { sid, ownerUid, createdAt, expiresAt, revokedAt|usedAt }
 * under a hashed id. Planned: those of a session planned for deletion, and
 * expired ones whose session was not in the inventory. Only sid and expiresAt
 * are projected; ownerUid is never read. Counts only in the report.
 */
async function planProjectorRecords(db, now, existingSids, plannedSids) {
  const report = {
    planned: { capabilities: 0, pairs: 0 },
    deleted: { capabilities: 0, pairs: 0 },
    forDeletedSessions: 0,
    expiredOrphans: 0,
    keptSessionNotDeleted: 0,
    changedBeforeDelete: 0,
    alreadyAbsent: 0,
    scanCapped: false,
  };
  const targets = [];
  for (const [kind, name] of Object.entries(PROJECTOR_COLLECTIONS)) {
    const seen = new Set();
    const add = (d, reason) => {
      if (seen.has(d.id)) return;
      seen.add(d.id);
      targets.push({ kind, name, id: d.id, sid: d.sid, expiresAt: d.expiresAt, reason });
      report.planned[kind]++;
      report[reason]++;
    };
    for (const sid of plannedSids) {
      const snap = await db.collection(name).where('sid', '==', sid).select('sid', 'expiresAt').limit(LIMITS.projectorRecords + 1).get();
      if (snap.docs.length > LIMITS.projectorRecords) { report.scanCapped = true; continue; }
      for (const d of snap.docs) add({ ...d.data(), id: d.id }, 'forDeletedSessions');
    }
    const expired = await db.collection(name).where('expiresAt', '<=', now).select('sid', 'expiresAt').limit(LIMITS.projectorRecords + 1).get();
    if (expired.docs.length > LIMITS.projectorRecords) report.scanCapped = true;
    for (const d of expired.docs.slice(0, LIMITS.projectorRecords)) {
      const r = { ...d.data(), id: d.id };
      if (plannedSids.has(r.sid) || (segmentOK(r.sid) && existingSids.has(r.sid))) continue;
      add(r, 'expiredOrphans');
    }
  }
  return { report, targets };
}

/** Each delete re-reads the record and its session in one transaction. Returns the error count. */
async function deleteProjectorRecords(db, now, projector, deletedSids) {
  const { report, targets } = projector;
  let errors = 0;
  for (const t of targets) {
    if (t.reason === 'forDeletedSessions' && !deletedSids.has(t.sid)) { report.keptSessionNotDeleted++; continue; }
    try {
      const ref = db.collection(t.name).doc(t.id);
      const gone = await db.runTransaction(async tx => {
        const reads = [ref];
        if (segmentOK(t.sid)) reads.push(db.collection('sessions').doc(t.sid));
        const [rec, session] = await tx.getAll(...reads, { fieldMask: ['sid', 'expiresAt'] });
        if (!rec.exists) return 'absent';
        const d = rec.data();
        // A reused pairing-code hash may now belong to a new session: keep it.
        if (d.sid !== t.sid || d.expiresAt !== t.expiresAt || session?.exists) return 'changed';
        if (t.reason === 'expiredOrphans' && !(epochOK(d.expiresAt) && d.expiresAt <= now)) return 'changed';
        tx.delete(ref);
        return 'deleted';
      });
      if (gone === 'deleted') report.deleted[t.kind]++;
      else if (gone === 'changed') report.changedBeforeDelete++;
      else report.alreadyAbsent++;
    } catch {
      errors++;
    }
  }
  return errors;
}

/**
 * @param {object} o
 * @param {object} [o.db] Firestore Admin instance for the same demo emulator project (tests); otherwise one is created.
 * @param {number} [o.now]
 * @param {object} [o.policy] { participantDataDays<=7, keepAggregates=false, aggregateDays<=90 }
 * @param {object} o.guard { env?, allowClockOverride? } — env is checked with the emulator guard.
 * @param {'dry-run'|'apply'} [o.mode] default 'dry-run'; only 'apply' deletes.
 */
export async function applyRetention({ db, now = Date.now(), policy = {}, guard = { env: process.env }, mode = 'dry-run' } = {}) {
  const config = assertGuards(guard);
  const p = normalizePolicy(policy);
  if (mode !== 'dry-run' && mode !== 'apply') fail('INVALID_MODE');
  if (!epochOK(now)) fail('INVALID_CLOCK');
  if (mode === 'apply' && guard.allowClockOverride !== true && Math.abs(now - Date.now()) > CLOCK_SKEW_MS) fail('CLOCK_OVERRIDE_REFUSED');

  let owned = null;
  if (db === undefined) {
    owned = initEmulatorAdmin({ env: guard.env ?? process.env, requireAuth: false, requireFirestore: true });
    db = owned.db;
  }
  try {
    assertDatabaseMatches(db, config);
    return await run(db, now, p, mode === 'apply');
  } finally {
    if (owned) await owned.close();
  }
}

async function run(db, now, policy, apply) {
  const sessions = await scan(db, 'sessions', SESSION_METADATA_FIELDS, LIMITS.sessions);
  const joinCodes = (await scan(db, 'joinCodes', ['sessionId', 'expiresAt'], LIMITS.joinCodes))
    .map(j => ({ id: j.id, sessionId: j.sessionId, expiresAt: j.expiresAt }));
  const sids = new Set(sessions.map(s => s.id));

  const tally = { planned: zero(KINDS), deleted: zero(KINDS), alreadyAbsent: 0, held: zero(HELD_REASONS), reused: 0, abandoned: 0, errors: 0 };
  const aggregates = { enabled: policy.keepAggregates, sessionsPlanned: 0, sessionsAdded: 0, skippedPastKeepWindow: 0, expiredPlanned: 0, expiredDeleted: 0, malformedHeld: 0 };
  const actions = [];
  let budget = LIMITS.descendants, capped = false;

  for (const s of sessions) {
    // Eligibility is decided by retention-preview itself, one session at a time.
    const first = previewOne(s, joinCodes, [], now, policy);
    if (first.sessionClassification.eligible !== 1) { tally.held[heldReason(first.sessionClassification)]++; continue; }
    const anchor = retentionAnchor(s);
    if (anchor + policy.participantDataDays * DAY_MS > now) { tally.held.withinParticipantWindow++; continue; }
    if (capped) { tally.held.deferredByRunCap++; continue; }
    let descendants;
    try {
      descendants = await listDescendantRefs(db.collection('sessions').doc(s.id), budget);
    } catch (e) {
      if (!ownError(e)) throw e;
      tally.held.unknownDescendant++; continue;
    }
    if (descendants === null) { capped = true; tally.held.deferredByRunCap++; continue; }
    budget -= descendants.length;
    const full = previewOne(s, joinCodes, descendants, now, policy);
    if (full.sessionClassification.eligible !== 1) { tally.held[heldReason(full.sessionClassification)]++; continue; }
    const counts = full.candidateReferenceCounts;
    for (const k of KINDS) tally.planned[k] += counts[k];
    tally.reused += full.reusedJoinCodesPreserved;
    tally.abandoned += full.abandonedCandidates;
    const kindByDepth = path => {
      const seg = path.split('/');
      if (seg.length === 6) return seg[4] === 'submissions' ? 'submissions' : 'results';
      return seg[2];
    };
    actions.push({
      sid: s.id, code: s.code, status: s.status, expiresAt: s.expiresAt, anchor, counts,
      deleteCode: counts.joinCodes === 1,
      children: descendants.map(path => ({ path, kind: kindByDepth(path) })),
    });
    if (policy.keepAggregates) {
      if (aggregateSlot(anchor, policy).keepUntil > now) aggregates.sessionsPlanned++;
      else aggregates.skippedPastKeepWindow++;
    }
  }

  const aggregateDocs = await scan(db, AGGREGATE_COLLECTION, ['keepUntil'], LIMITS.aggregates).catch(e => {
    if (e?.code === 'INVENTORY_LIMIT') return null;
    throw e;
  });
  const expiredAggregates = [];
  for (const a of aggregateDocs ?? []) {
    if (!epochOK(a.keepUntil)) { aggregates.malformedHeld++; continue; }
    if (a.keepUntil <= now) expiredAggregates.push(a.id);
  }
  aggregates.expiredPlanned = expiredAggregates.length;

  const projector = await planProjectorRecords(db, now, sids, new Set(actions.map(a => a.sid)));
  const deletedSids = new Set();

  if (apply) {
    for (const a of actions) {
      try {
        const rootRef = db.collection('sessions').doc(a.sid);
        const [pre] = await db.getAll(rootRef, { fieldMask: SESSION_METADATA_FIELDS });
        if (!sameMeta(pre, a, now)) { tally.held.changedBeforeDelete++; continue; }
        await deleteChildren(db, a.children, tally);
        if (await hasChildren(rootRef)) { tally.held.childrenRemain++; continue; }
        const codeRef = db.collection('joinCodes').doc(a.code);
        const slot = aggregateSlot(a.anchor, policy);
        const addAggregate = policy.keepAggregates && slot.keepUntil > now;
        const outcome = await db.runTransaction(async tx => {
          const [root, code] = await tx.getAll(rootRef, codeRef, { fieldMask: [...SESSION_METADATA_FIELDS, 'sessionId'] });
          if (!sameMeta(root, a, now)) return { changed: true };
          tx.delete(rootRef);
          let codeDeleted = false;
          if (a.deleteCode && code.exists && code.data().sessionId === a.sid && epochOK(code.data().expiresAt) && code.data().expiresAt <= now) {
            tx.delete(codeRef);
            codeDeleted = true;
          }
          if (addAggregate) {
            // Counts only: no session, pack, person, code or answer data.
            tx.set(db.collection(AGGREGATE_COLLECTION).doc(slot.id), {
              kind: 'ANONYMOUS_RETENTION_AGGREGATE',
              month: slot.id,
              keepUntil: slot.keepUntil,
              sessionsFinished: FieldValue.increment(a.status === 'FINISHED' ? 1 : 0),
              sessionsCancelled: FieldValue.increment(a.status === 'CANCELLED' ? 1 : 0),
              sessionsAbandoned: FieldValue.increment(a.status !== 'FINISHED' && a.status !== 'CANCELLED' ? 1 : 0),
              participants: FieldValue.increment(a.counts.participants),
              rounds: FieldValue.increment(a.counts.rounds),
              submissions: FieldValue.increment(a.counts.submissions),
              practiceChoices: FieldValue.increment(a.counts.practice),
            }, { merge: true });
          }
          return { changed: false, codeDeleted };
        });
        if (outcome.changed) { tally.held.changedBeforeDelete++; continue; }
        tally.deleted.sessions++;
        deletedSids.add(a.sid);
        if (outcome.codeDeleted) tally.deleted.joinCodes++;
        else if (a.deleteCode) tally.reused++;
        if (addAggregate) aggregates.sessionsAdded++;
      } catch {
        // Never surface SDK text (it can contain paths). The session root stays,
        // so the next run resumes safely.
        tally.errors++;
      }
    }
    tally.errors += await deleteProjectorRecords(db, now, projector, deletedSids);
    for (const id of expiredAggregates) {
      try {
        await db.collection(AGGREGATE_COLLECTION).doc(id).delete({ exists: true });
        aggregates.expiredDeleted++;
      } catch (e) {
        if (!NOT_FOUND(e)) tally.errors++;
      }
    }
  }

  const sum = o => Object.values(o).reduce((x, y) => x + y, 0);
  return {
    mode: apply ? 'RETENTION_APPLY_EMULATOR' : 'RETENTION_DRY_RUN_EMULATOR',
    evaluatedAt: now,
    policy: { participantDataDays: policy.participantDataDays, keepAggregates: policy.keepAggregates, aggregateDays: policy.aggregateDays },
    sessionsScanned: sessions.length,
    joinCodesScanned: joinCodes.length,
    plannedReferences: tally.planned,
    totalPlannedReferences: sum(tally.planned),
    deletedDocuments: tally.deleted,
    totalDeletedDocuments: sum(tally.deleted),
    alreadyAbsentReferences: tally.alreadyAbsent,
    heldBack: tally.held,
    reusedJoinCodesPreserved: tally.reused,
    abandonedSessionsPlanned: tally.abandoned,
    orphanOrUnmatchedJoinCodes: joinCodes.filter(j => !sids.has(j.sessionId)).length,
    aggregates: { ...aggregates, scanCapped: aggregateDocs === null },
    projectorRecords: projector.report,
    errors: tally.errors,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length === 1 && !['--dry-run', '--apply'].includes(args[0]))) fail('UNKNOWN_ARGUMENT');
    const mode = args[0] === '--apply' ? 'apply' : 'dry-run';
    const report = await applyRetention({ mode, guard: { env: process.env } });
    console.log(JSON.stringify(report, null, 2));
    if (report.errors > 0) process.exitCode = 1;
  } catch (e) {
    // Only this module's own fixed codes are printed; never SDK text, hosts, ids or paths.
    const code = e?.retentionApply && /^[A-Z_]{3,40}$/.test(e.code) ? ' (' + e.code + ')' : '';
    console.error('RETENTION_APPLY_FAILED' + code + ': check explicit demo emulator configuration, local availability, arguments and limits.');
    process.exitCode = 1;
  }
}
