/**
 * Minimal in-memory transactional Firestore-compatible test double.
 * Used ONLY for unit/contract verification when JVM/Firestore Emulator is unavailable.
 * Does NOT replace real Firestore Emulator or Firestore Rules engine testing.
 */
import assert from 'node:assert/strict';

export class InMemoryFirestoreDouble {
  constructor() {
    this.docs = new Map();
    this.readEvents = [];
    this.versions = new Map();
    this._txQueue = Promise.resolve();
  }
  _docRef(path) {
    const db = this;
    return {
      path,
      id: path.split('/').at(-1),
      collection(name) {
        return db._colRef(`${path}/${name}`);
      },
      async get() {
        const val = db.docs.get(path);
        db.readEvents.push({ kind: 'point', path });
        return {
          id: path.split('/').at(-1),
          exists: val !== undefined,
          updateTime: db.versions.get(path) ?? 0,
          data: () => (val === undefined ? undefined : structuredClone(val)),
        };
      },
      async set(data) {
        db.docs.set(path, structuredClone(data));
        db.versions.set(path, (db.versions.get(path) ?? 0) + 1);
      },
      async update(patch, precondition) {
        if (precondition && precondition.lastUpdateTime !== (db.versions.get(path) ?? 0)) {
          throw Object.assign(new Error('FAILED_PRECONDITION'), {code:9});
        }
        const cur = db.docs.get(path);
        if (!cur) throw new Error(`NOT_FOUND: ${path}`);
        db.docs.set(path, { ...structuredClone(cur), ...structuredClone(patch) });
        db.versions.set(path, (db.versions.get(path) ?? 0) + 1);
      },
    };
  }
  _colRef(prefix) {
    const db = this;
    const listDocs = (filterFn = null) => {
      const depth = prefix.split('/').length + 1;
      const out = [];
      for (const [k, v] of db.docs.entries()) {
        if (k.startsWith(prefix + '/') && k.split('/').length === depth) {
          if (!filterFn || filterFn(v)) {
            out.push({
              id: k.split('/').at(-1),
              exists: true,
              data: () => structuredClone(v),
            });
          }
        }
      }
      return { docs: out };
    };
    return {
      path: prefix,
      doc(docId) {
        return db._docRef(`${prefix}/${docId}`);
      },
      where(field, op, value) {
        assert.equal(op, '==');
        return {
          async get() {
            const result = listDocs(v => v?.[field] === value);
            db.readEvents.push({ kind: 'collection', path: prefix, returned: result.docs.length });
            return result;
          },
        };
      },
      async get() {
        const result = listDocs();
        db.readEvents.push({ kind: 'collection', path: prefix, returned: result.docs.length });
        return result;
      },
      count() {
        return {
          async get() {
            const depth = prefix.split('/').length + 1;
            let count = 0;
            for (const key of db.docs.keys()) {
              if (key.startsWith(prefix + '/') && key.split('/').length === depth) count++;
            }
            db.readEvents.push({ kind: 'count', path: prefix, matched: count });
            return { data: () => ({ count }) };
          },
        };
      },
    };
  }
  collection(name) {
    return this._colRef(name);
  }
  async runTransaction(fn) {
    let release;
    const prev = this._txQueue;
    this._txQueue = new Promise(r => {
      release = r;
    });
    await prev;
    try {
      let wrote = false;
      const staged = [];
      const tx = {
        async get(ref) {
          if (wrote) throw new Error('Firestore transactions require all reads before writes.');
          return ref.get();
        },
        set(ref, data) {
          wrote = true;
          staged.push({ op: 'set', path: ref.path, data: structuredClone(data) });
        },
        update(ref, patch) {
          wrote = true;
          staged.push({ op: 'update', path: ref.path, data: structuredClone(patch) });
        },
      };
      const result = await fn(tx);
      for (const s of staged) {
        this.versions.set(s.path, (this.versions.get(s.path) ?? 0) + 1);
        if (s.op === 'set') {
          this.docs.set(s.path, s.data);
        } else {
          const cur = this.docs.get(s.path);
          if (!cur) throw new Error(`NOT_FOUND: ${s.path}`);
          this.docs.set(s.path, { ...structuredClone(cur), ...s.data });
        }
      }
      return result;
    } finally {
      release();
    }
  }
}
