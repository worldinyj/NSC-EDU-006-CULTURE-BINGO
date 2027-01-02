/**
 * CULTURE BINGO retention preview (development only).
 * No Firestore writes/deletes are implemented. Inventory output is aggregate-only.
 * retention-apply.mjs reuses this module's classification, anchor, caps and
 * reference walk (exported below) so both judge a session the same way.
 */
import { pathToFileURL } from 'node:url';
import { assertEmulatorConfig, initEmulatorAdmin } from './firebase-emulator-guard.mjs';

export const TERMINAL_STATUSES = Object.freeze(new Set(['FINISHED', 'CANCELLED']));
const TERMINAL = TERMINAL_STATUSES;
const KNOWN_STATUS = new Set(['LOBBY', 'ROUND_OPEN', 'ROUND_CLOSED', 'ROUND_REVEALED', ...TERMINAL]);
export const RETENTION_LIMITS = Object.freeze({ sessions: 250, joinCodes: 500, descendants: 5000, depth: 6, collectionsPerDoc: 32 });
const LIMITS = RETENTION_LIMITS;
const DAY_MS = 24 * 60 * 60 * 1000;
// Accepted development default (2027-01-02): participant data goes 7 days after
// the anchor. A never-finished session counts as abandoned after the same span.
export const DEFAULT_ABANDONED_AFTER_MS = 7 * DAY_MS;
export const RETENTION_POLICY_STATUS = 'dev-default-accepted-2027-01-02';
// Root fields the scanners project: metadata only, never names, answers or content.
export const SESSION_METADATA_FIELDS = Object.freeze(['sid', 'code', 'status', 'expiresAt', 'createdAt', 'finishedAt', 'cancelledAt']);
const EMPTY_COUNTS = Object.freeze({ sessions: 0, private: 0, participants: 0, rounds: 0, submissions: 0, results: 0, practice: 0, events: 0, joinCodes: 0 });
const codeOK = v => typeof v === 'string' && /^\d{6}$/.test(v);
const segmentOK = v => typeof v === 'string' && v.length > 0 && v.length <= 1500 && !v.includes('/');
const epochOK = n => Number.isSafeInteger(n) && n > 0;
const fail = code => { throw Object.assign(new Error(code), { code, retentionPreview: true }); };

/**
 * The 7-day participant-data anchor: finishedAt (FINISHED) or cancelledAt
 * (CANCELLED) when present and plausible, else createdAt, else expiresAt.
 * Older documents without the end timestamps keep working unchanged.
 */
export function retentionAnchor(s) {
  if (!s || !epochOK(s.expiresAt)) return null;
  const created = epochOK(s.createdAt) && s.createdAt <= s.expiresAt ? s.createdAt : null;
  const ended = s.status === 'FINISHED' ? s.finishedAt : s.status === 'CANCELLED' ? s.cancelledAt : undefined;
  if (epochOK(ended) && ended <= s.expiresAt && (created === null || ended >= created)) return ended;
  return created ?? s.expiresAt;
}

const metadataOK = s => epochOK(s.expiresAt) && KNOWN_STATUS.has(s.status) && codeOK(s.code) && s.sid === s.id && segmentOK(s.id);

/**
 * 'candidate' (terminal and access closed), 'abandoned' (never finished, access
 * closed and anchor older than abandonedAfterMs: treated as a candidate),
 * or the held reason: 'malformed', 'active', 'expiredNonterminal', 'notYetExpired'.
 */
export function accessClass(s, now, abandonedAfterMs = DEFAULT_ABANDONED_AFTER_MS) {
  if (!metadataOK(s)) return 'malformed';
  if (!TERMINAL.has(s.status)) {
    if (s.expiresAt > now) return 'active';
    return retentionAnchor(s) + abandonedAfterMs <= now ? 'abandoned' : 'expiredNonterminal';
  }
  return s.expiresAt > now ? 'notYetExpired' : 'candidate';
}

/**
 * Reference-only recursive walk (listCollections/listDocuments; no document
 * reads). Returns the descendant paths, or null when more than `budget`
 * references would be listed. Depth and per-document collection caps throw.
 */
export async function listDescendantRefs(rootRef, budget = LIMITS.descendants) {
  const paths = [];
  async function walk(ref, depth) {
    if (depth >= LIMITS.depth) fail('DESCENDANT_DEPTH_LIMIT');
    const collections = await ref.listCollections();
    if (!Array.isArray(collections) || collections.length > LIMITS.collectionsPerDoc) fail('DESCENDANT_LIMIT');
    for (const col of collections) {
      const docs = await col.listDocuments();
      if (!Array.isArray(docs)) fail('DESCENDANT_LIMIT');
      if (paths.length + docs.length > budget) return false;
      for (const doc of docs) {
        paths.push(doc.path);
        if (!(await walk(doc, depth + 1))) return false;
      }
    }
    return true;
  }
  return (await walk(rootRef, 0)) ? paths : null;
}

function kindOf(path, sid) {
  const p = path.split('/');
  if (p[0] !== 'sessions' || p[1] !== sid || p.some(s => !segmentOK(s))) return null;
  if (p.length === 4) {
    if (p[2] === 'private') return p[3] === 'content' ? 'private' : null;
    if (['participants', 'rounds', 'practice', 'events'].includes(p[2])) return p[2];
  }
  if (p.length === 6 && p[2] === 'rounds') {
    if (p[4] === 'submissions') return 'submissions';
    if (p[4] === 'results' && p[5] === 'aggregate') return 'results';
  }
  return null;
}

/**
 * The only inputs are root metadata and child document references. No answer,
 * UID, participant name, source text, choice, token or content fields are read.
 * Candidates require a terminal state and expiresAt <= now, or an abandoned
 * session (never finished, expired, anchor older than abandonedAfterMs).
 * An expired unfinished session inside that span is held as expiredNonterminal.
 */
function evaluate({ sessions, joinCodes }, now, abandonedAfterMs = DEFAULT_ABANDONED_AFTER_MS) {
  if (!epochOK(now) || !Array.isArray(sessions) || !Array.isArray(joinCodes) || !epochOK(abandonedAfterMs)) fail('INVALID_INVENTORY');
  if (sessions.length > LIMITS.sessions || joinCodes.length > LIMITS.joinCodes) fail('INVENTORY_LIMIT');
  const counts = { ...EMPTY_COUNTS };
  const status = { eligible: 0, active: 0, notYetExpired: 0, expiredNonterminal: 0, malformed: 0, unknownDescendant: 0, joinConflict: 0 };
  const mapping = new Map(), sids = new Set(), actions = [];
  let seenRefs = 0, orphanJoinCodes = 0, reusedJoinCodesPreserved = 0, abandonedCandidates = 0;
  for (const j of joinCodes) {
    if (!j || !codeOK(j.id) || mapping.has(j.id)) fail('INVALID_JOIN_INVENTORY');
    mapping.set(j.id, j);
  }
  for (const s of sessions) {
    if (!s || !segmentOK(s.id) || sids.has(s.id)) fail('INVALID_SESSION_INVENTORY');
    sids.add(s.id);
  }
  for (const j of joinCodes) {
    if (!segmentOK(j.sessionId) || !sids.has(j.sessionId)) orphanJoinCodes++;
  }
  for (const s of sessions) {
    const access = accessClass(s, now, abandonedAfterMs);
    if (access !== 'candidate' && access !== 'abandoned') { status[access]++; continue; }
    if (!Array.isArray(s.descendants)) fail('INCOMPLETE_DESCENDANTS');
    seenRefs += s.descendants.length;
    if (seenRefs > LIMITS.descendants) fail('DESCENDANT_LIMIT');
    const seen = new Set(), local = { ...EMPTY_COUNTS }, paths = [];
    let unrecognized = false;
    for (const p of s.descendants) {
      if (typeof p !== 'string' || seen.has(p)) fail('INVALID_DESCENDANT_INVENTORY');
      seen.add(p);
      const kind = kindOf(p, s.id);
      if (!kind) { unrecognized = true; continue; }
      local[kind]++;
      paths.push(p);
    }
    if (unrecognized) { status.unknownDescendant++; continue; }

    // A code can be reused after expiry. Never target a code now pointing
    // elsewhere. Any extra, conflicting, or not-yet-expired alias blocks cleanup.
    const linked = joinCodes.filter(j => j.sessionId === s.id);
    const slot = mapping.get(s.code);
    if (linked.some(j => j.id !== s.code || !epochOK(j.expiresAt) || j.expiresAt > now || j.expiresAt !== s.expiresAt)) {
      status.joinConflict++; continue;
    }
    if (slot && !segmentOK(slot.sessionId)) { status.joinConflict++; continue; }
    if (slot && slot.sessionId !== s.id) reusedJoinCodesPreserved++;
    if (linked.length === 1) {
      paths.push('joinCodes/' + linked[0].id);
      local.joinCodes++;
    }
    local.sessions++;
    // Child-before-parent order for simulation; actual deletion must use
    // transaction/maintenance safeguards not implemented by this module.
    const ordered = paths.sort((a,b) => b.split('/').length - a.split('/').length || a.localeCompare(b));
    ordered.push('sessions/' + s.id);
    actions.push({ sid: s.id, expiresAt: s.expiresAt, status: s.status, paths: ordered });
    status.eligible++;
    if (access === 'abandoned') abandonedCandidates++;
    for (const k of Object.keys(counts)) counts[k] += local[k];
  }
  return {
    actions,
    report: {
      mode: 'READ_ONLY_RETENTION_PREVIEW',
      evaluatedAt: now,
      sessionsScanned: sessions.length,
      joinCodesScanned: joinCodes.length,
      sessionClassification: status,
      candidateReferenceCounts: counts,
      totalCandidateReferences: Object.values(counts).reduce((a,b)=>a+b,0),
      orphanOrUnmatchedJoinCodes: orphanJoinCodes,
      reusedJoinCodesPreserved,
      // Included in sessionClassification.eligible: never-finished sessions
      // whose access closed more than the abandoned span ago.
      abandonedCandidates,
      writes: 0,
      deletes: 0,
      liveDeletionEnabled: false,
      // The draft periods were accepted as the development default only;
      // running against a real database is still not approved.
      policy: RETENTION_POLICY_STATUS,
      realDatabaseApproved: false
    }
  };
}

/** Pure aggregate-only planner, useful for tests and offline synthetic previews. */
export function previewRetentionInventory(inventory, { now = Date.now(), abandonedAfterMs = DEFAULT_ABANDONED_AFTER_MS } = {}) {
  return evaluate(inventory, now, abandonedAfterMs).report;
}

/**
 * Pure simulation, NOT a database executor. Requires an explicit test marker
 * and synthetic fixture namespace. Re-evaluate a fresh metadata inventory;
 * fail closed if the projected action set changed. Return aggregate evidence
 * only. Neither inventory nor any external database is mutated.
 */
export function simulateSyntheticRetention({ planned, current, plannedAt, now, fixture }) {
  if (fixture !== 'SYNTHETIC_RETENTION_FIXTURE_ONLY' || !epochOK(plannedAt) || !epochOK(now) || now < plannedAt) fail('SYNTHETIC_FIXTURE_REQUIRED');
  for (const v of [planned, current]) {
    if (!Array.isArray(v?.sessions) || !v.sessions.every(s => s.syntheticFixture === true && s.id.startsWith('fixture-')) ||
        !Array.isArray(v.joinCodes) || !v.joinCodes.every(j => j.syntheticFixture === true && typeof j.sessionId === 'string' && j.sessionId.startsWith('fixture-'))) {
      fail('SYNTHETIC_FIXTURE_REQUIRED');
    }
  }
  const a = evaluate(planned, plannedAt), b = evaluate(current, now);
  const signature = x => JSON.stringify(x.actions.map(v => [v.sid, v.expiresAt, v.status, v.paths]).sort((p,q)=>p[0].localeCompare(q[0])));
  if (signature(a) !== signature(b)) fail('STALE_RETENTION_PLAN');
  return { ...b.report, mode: 'SYNTHETIC_CLEANUP_SIMULATION', simulatedRemovals: b.report.totalCandidateReferences };
}

// Query only root metadata, and inspect descendants by references. The
// reference listing may include missing parent placeholders; reported counts
// are explicitly references, not guaranteed billing/read or deletion counts.
async function inventoryFromFirestore(db, now) {
  const scan = async (name, projection, cap) => {
    const snap = await db.collection(name).select(...projection).limit(cap + 1).get();
    if (!Array.isArray(snap.docs) || snap.docs.length > cap) fail('INVENTORY_LIMIT');
    return snap.docs.map(d => ({ ...d.data(), id: d.id }));
  };
  const sessions = await scan('sessions', SESSION_METADATA_FIELDS, LIMITS.sessions);
  const joinCodes = await scan('joinCodes', ['sessionId', 'expiresAt'], LIMITS.joinCodes);
  let budget = LIMITS.descendants;
  for (const s of sessions) {
    const access = accessClass(s, now);
    if (access === 'candidate' || access === 'abandoned') {
      const paths = await listDescendantRefs(db.collection('sessions').doc(s.id), budget);
      if (paths === null) fail('DESCENDANT_LIMIT');
      budget -= paths.length;
      s.descendants = paths;
    }
  }
  return { sessions, joinCodes };
}

/** Guarded emulator-only read. Caller injection is for test doubles only. */
export async function previewEmulatorRetention({ env = process.env, now = Date.now(), testDatabase } = {}) {
  assertEmulatorConfig({ env, requireAuth: false, requireFirestore: true });
  if (!epochOK(now)) fail('INVALID_INVENTORY');
  if (testDatabase !== undefined) {
    if (!testDatabase || typeof testDatabase.collection !== 'function' || env.RETENTION_SYNTHETIC_TEST !== '1') fail('SYNTHETIC_FIXTURE_REQUIRED');
    return previewRetentionInventory(await inventoryFromFirestore(testDatabase, now), { now });
  }
  const admin = initEmulatorAdmin({ env, requireAuth: false, requireFirestore: true });
  try {
    return previewRetentionInventory(await inventoryFromFirestore(admin.db, now), { now });
  } finally {
    await admin.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length > 2) fail('DRY_RUN_ONLY_NO_ARGUMENTS');
    console.log(JSON.stringify(await previewEmulatorRetention(), null, 2));
  } catch {
    // Never send an SDK exception, URL, path, document value or credentials
    // to logs. The caller can verify local configuration and caps separately.
    console.error('RETENTION_PREVIEW_FAILED: check explicit demo emulator configuration, local availability, and inventory limits.');
    process.exitCode = 1;
  }
}
