/** Offline validation boundary for synthetic staging candidates; not a runtime adapter. */
import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { allowedHosts, canonicalHash, publishedCatalog } from './content-review.mjs';

const APP = 'NSC-EDU-006';
const MODE = 'synthetic_test';
const RELEASE_FIELDS = ['version', 'commit', 'tree'];
const ready = Object.freeze({
  schemaVersion: 1, app: APP, mode: MODE, runtimeAvailable: false, deployAllowed: false,
  writes: 0, networkCalls: 0,
});
const check = (condition, code) => {
  if (!condition) throw Object.assign(new Error(code), {code});
};
const matches = (x, re) => typeof x === 'string' && re.test(x);
const sha256 = x => matches(x, /^[a-f0-9]{64}$/);
const sha1 = x => matches(x, /^[a-f0-9]{40}$/);
const packId = x => matches(x, /^[A-Z0-9-]{3,64}$/);
const packVersion = x => Number.isSafeInteger(x) && x >= 1;
const fields = (value, keys, code) => {
  check(value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value,k)), code);
};
function versionedRelease(release, code) {
  fields(release, RELEASE_FIELDS, code);
  check(matches(release.version, /^0\.\d+\.\d+-dev$/) && sha1(release.commit) && sha1(release.tree), code);
}
function normalize(code, operation) {
  try { return operation(); } catch { check(false, code); }
}

/**
 * The release pin is supplied independently of the candidate; its origin is the
 * caller's trust boundary. Never compute a trusted pin from an incoming candidate.
 * No defaults, environment-derived pins, signing, credentials, or cloud callbacks.
 */
export function createOfflineStagingAdapter({releasePin} = {}) {
  const pin = releasePin === undefined ? null : normalize('INVALID_RELEASE_PIN', () => structuredClone(releasePin));
  if (releasePin !== undefined) {
    fields(pin, ['schemaVersion','app','mode','release','manifestSha256'], 'INVALID_RELEASE_PIN');
    check(pin.schemaVersion === 1 && pin.app === APP && pin.mode === MODE &&
      sha256(pin.manifestSha256), 'INVALID_RELEASE_PIN');
    versionedRelease(pin.release, 'INVALID_RELEASE_PIN');
  }
  return Object.freeze({
    status: Object.freeze({...ready, status: pin ? 'PIN_PRESENT_CANDIDATE_NOT_VALIDATED' : 'BLOCKED_NO_TRUSTED_RELEASE_PIN'}),
    loadCandidate(input) {
      check(pin !== null, 'TRUSTED_RELEASE_PIN_REQUIRED');
      const candidate = normalize('INVALID_CANDIDATE', () => structuredClone(input));
      fields(candidate, ['manifest','bundle','events','trust'], 'INVALID_CANDIDATE');
      const {manifest,bundle,events,trust} = candidate;
      fields(manifest, ['schemaVersion','app','mode','release','bundleSha256','eventsSha256',
        'trustSha256','sourceHosts','packs'], 'INVALID_MANIFEST');
      check(manifest.schemaVersion === 1 && manifest.app === APP && manifest.mode === MODE &&
        [manifest.bundleSha256,manifest.eventsSha256,manifest.trustSha256].every(sha256), 'INVALID_MANIFEST');
      versionedRelease(manifest.release, 'INVALID_MANIFEST_RELEASE');
      check(RELEASE_FIELDS.every(k => pin.release[k] === manifest.release[k]), 'PINNED_RELEASE_MISMATCH');
      const digest = value => normalize('INVALID_CANONICAL_DATA', () => canonicalHash(value));
      check(digest(manifest) === pin.manifestSha256, 'PINNED_MANIFEST_MISMATCH');
      check(digest(bundle) === manifest.bundleSha256, 'BUNDLE_DIGEST_MISMATCH');
      check(digest(events) === manifest.eventsSha256, 'EVENT_LOG_DIGEST_MISMATCH');
      check(digest(trust) === manifest.trustSha256, 'CONTENT_TRUST_DIGEST_MISMATCH');

      check(Array.isArray(manifest.sourceHosts) && manifest.sourceHosts.length <= 100 &&
        [...manifest.sourceHosts].every(h => matches(h, /^[a-z0-9.-]{1,253}$/)) &&
        new Set(manifest.sourceHosts).size === manifest.sourceHosts.length, 'INVALID_SOURCE_HOSTS');
      const sourceHosts = normalize('INVALID_SOURCE_HOSTS', () => allowedHosts(manifest.sourceHosts.join(',')));
      const approved = normalize('CONTENT_VERIFICATION_FAILED', () => publishedCatalog(bundle,events,trust,{sourceHosts}));
      const pins = manifest.packs;
      check(Array.isArray(pins) && pins.length >= 1 && pins.length <= 500, 'INVALID_PACK_SELECTION');
      const selected = new Map();
      for (const p of pins) {
        fields(p, ['packId','version','hash'], 'INVALID_PACK_SELECTION');
        check(packId(p.packId) && packVersion(p.version) && sha256(p.hash) &&
          !selected.has(p.packId), 'INVALID_PACK_SELECTION');
        const matching = approved.find(a => a.packId === p.packId && a.version === p.version && a.hash === p.hash);
        check(matching, 'PACK_NOT_CURRENTLY_APPROVED');
        selected.set(p.packId, {
          metadata: Object.freeze({packId:p.packId, version:p.version, hash:p.hash}),
          pack: bundle.packs.find(a => a.packId === p.packId && a.version === p.version),
        });
      }
      return Object.freeze({
        summary: Object.freeze({...ready,status:'SYNTHETIC_CANDIDATE_VALIDATED',approvedPackCount:selected.size}),
        listPacks: () => Object.freeze([...selected.values()].map(x => x.metadata)),
        loadPack(id, version, hash) {
          const item = selected.get(id);
          check(item && item.metadata.version === version && item.metadata.hash === hash, 'PACK_PIN_REQUIRED_OR_UNAVAILABLE');
          return structuredClone(item.pack); // Detached verified metadata, never rewrite draft status.
        },
      });
    },
  });
}

/** Bounded reads on an opened regular file, without path/parse details in output. */
function readLocalJson(path, maxBytes) {
  return normalize('INVALID_LOCAL_JSON', () => {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      check(stat.isFile() && stat.size <= maxBytes, 'INVALID_LOCAL_JSON');
      const buf = Buffer.alloc(stat.size + 1);
      let total = 0;
      while (total < buf.length) {
        const count = readSync(fd, buf, total, buf.length-total, null);
        if (!count) break;
        total += count;
      }
      check(total === stat.size, 'INVALID_LOCAL_JSON');
      return JSON.parse(buf.subarray(0,total).toString('utf8'));
    } finally { closeSync(fd); }
  });
}
const entry = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (entry) {
  try {
    const args = process.argv.slice(2);
    check(args.length === 0 || args.length === 2, 'USAGE_RELEASE_PIN_AND_CANDIDATE');
    const adapter = createOfflineStagingAdapter(args.length ? {releasePin:readLocalJson(args[0],4096)} : {});
    const result = args.length ? adapter.loadCandidate(readLocalJson(args[1],8*1024*1024)).summary : adapter.status;
    console.log(JSON.stringify(result));
    process.exitCode = 2; // Like preflight: no result authorizes startup or deployment.
  } catch (err) {
    const code = matches(err?.code, /^[A-Z_]+$/) ? err.code : 'VALIDATION_FAILED';
    console.error('STAGING_ADAPTER_FAILED: '+code);
    process.exitCode = 1;
  }
}
