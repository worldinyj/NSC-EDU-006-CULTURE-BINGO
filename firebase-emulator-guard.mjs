/**
 * Fail-closed guard for local Firebase Emulator mode (NSC-EDU-006 v0.3.0-dev).
 * Refuses to initialize unless:
 *  1) FIREBASE_EMULATOR_MODE=1 is explicitly enabled,
 *  2) Project ID uses the offline "demo-*" prefix,
 *  3) Emulator host addresses point strictly to loopback (127.0.0.1 / localhost / [::1]),
 *  4) No live cloud service-account credential env vars are present.
 */
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function assertLoopbackHostPort(raw, envName) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`${envName} must be set to a loopback <host>:<port> in emulator mode (fail-closed).`);
  }
  const value = raw.trim();
  if (/^[a-z]+:\/\//i.test(value) || value.includes('/') || value.includes('@') || value.includes('?') || value.includes('#')) {
    throw new Error(`${envName} must be <host>:<port> without scheme/path/credentials (value redacted)`);
  }
  const match = value.match(/^(\[::1\]|[^:]+):(\d+)$/);
  if (!match) {
    throw new Error(`${envName} must match <host>:<port> (value redacted)`);
  }
  const [, host, portStr] = match;
  const port = Number(portStr);
  if (!LOOPBACK_HOSTS.has(host.toLowerCase()) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${envName} must target loopback (127.0.0.1, localhost, or [::1]) with valid port; refusing potential cloud endpoint.`);
  }
  return `${host.toLowerCase()}:${port}`;
}

export function assertDemoProjectId(projectId) {
  if (typeof projectId !== 'string' || !/^demo-[a-z0-9-]{3,50}$/.test(projectId.trim())) {
    throw new Error('FIREBASE_PROJECT_ID must start with "demo-" (lowercase alphanumeric/hyphen) to guarantee offline emulator isolation.');
  }
  return projectId.trim();
}

export function assertNoLiveCloudCredentials(env = process.env) {
  for (const key of ['GOOGLE_APPLICATION_CREDENTIALS', 'FIREBASE_SERVICE_ACCOUNT']) {
    if (env[key] && String(env[key]).trim() !== '') {
      throw new Error(`Refusing to start emulator mode while live credential env ${key} is set (fail-closed).`);
    }
  }
  if (env.FIREBASE_CONFIG && String(env.FIREBASE_CONFIG).trim() !== '') {
    let parsed;
    try {
      parsed = JSON.parse(String(env.FIREBASE_CONFIG));
    } catch {
      throw new Error('Refusing to start emulator mode with non-JSON FIREBASE_CONFIG (fail-closed).');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Refusing to start emulator mode with invalid FIREBASE_CONFIG (fail-closed).');
    }
    const demoProj = assertDemoProjectId(parsed.projectId);
    for (const forbidden of ['apiKey', 'credential', 'serviceAccount', 'private_key']) {
      if (parsed[forbidden]) {
        throw new Error(`Refusing to start emulator mode while FIREBASE_CONFIG contains ${forbidden} (fail-closed).`);
      }
    }
    if (parsed.databaseURL) {
      let dbUrl;
      try {
        dbUrl = new URL(String(parsed.databaseURL));
      } catch {
        throw new Error('Refusing to start emulator mode with invalid FIREBASE_CONFIG.databaseURL (fail-closed).');
      }
      if (!dbUrl.hostname.startsWith(`${demoProj}.`) && !LOOPBACK_HOSTS.has(dbUrl.hostname.toLowerCase())) {
        throw new Error('Refusing to start emulator mode with non-demo FIREBASE_CONFIG.databaseURL (fail-closed).');
      }
    }
  }
}

export function assertEmulatorConfig({ env = process.env, requireAuth = true, requireFirestore = true } = {}) {
  if (env.FIREBASE_EMULATOR_MODE !== '1') {
    throw new Error('FIREBASE_EMULATOR_MODE=1 must be explicitly specified.');
  }
  assertNoLiveCloudCredentials(env);
  const projectId = assertDemoProjectId(env.FIREBASE_PROJECT_ID || env.GCLOUD_PROJECT || '');
  const authEmulatorHost = requireAuth
    ? assertLoopbackHostPort(env.FIREBASE_AUTH_EMULATOR_HOST, 'FIREBASE_AUTH_EMULATOR_HOST')
    : (env.FIREBASE_AUTH_EMULATOR_HOST ? assertLoopbackHostPort(env.FIREBASE_AUTH_EMULATOR_HOST, 'FIREBASE_AUTH_EMULATOR_HOST') : null);
  const firestoreEmulatorHost = requireFirestore
    ? assertLoopbackHostPort(env.FIRESTORE_EMULATOR_HOST, 'FIRESTORE_EMULATOR_HOST')
    : (env.FIRESTORE_EMULATOR_HOST ? assertLoopbackHostPort(env.FIRESTORE_EMULATOR_HOST, 'FIRESTORE_EMULATOR_HOST') : null);
  return Object.freeze({ projectId, authEmulatorHost, firestoreEmulatorHost });
}

export function initEmulatorAdmin({ env = process.env, requireAuth = true, requireFirestore = true } = {}) {
  const config = assertEmulatorConfig({ env, requireAuth, requireFirestore });
  process.env.GCLOUD_PROJECT = config.projectId;
  if (config.authEmulatorHost) process.env.FIREBASE_AUTH_EMULATOR_HOST = config.authEmulatorHost;
  if (config.firestoreEmulatorHost) process.env.FIRESTORE_EMULATOR_HOST = config.firestoreEmulatorHost;

  const appName = `culture-bingo-emulator-${randomUUID()}`;
  const app = initializeApp({ projectId: config.projectId }, appName);
  const auth = requireAuth ? getAuth(app) : null;
  const db = requireFirestore ? getFirestore(app) : null;

  return {
    app,
    auth,
    db,
    config,
    async close() {
      await deleteApp(app);
    },
  };
}
