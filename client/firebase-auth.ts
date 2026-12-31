import { initializeApp, deleteApp } from 'firebase/app';
import {
  initializeAuth, connectAuthEmulator, browserSessionPersistence, inMemoryPersistence,
  signInAnonymously, signInWithEmailAndPassword, signOut, type Auth
} from 'firebase/auth';

export type ClientRole = 'guest' | 'host';
export interface EmulatorRuntime {
  authMode: 'firebase_emulator';
  projectId: string;
  authEmulatorUrl: string;
}
export function validateRuntime(runtime: EmulatorRuntime, pageOrigin: string) {
  const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
  if (runtime.authMode !== 'firebase_emulator' || !/^demo-[a-z0-9-]{3,50}$/.test(runtime.projectId))
    throw new Error('데모 에뮬레이터 설정이 필요합니다.');
  const page = new URL(pageOrigin), address = new URL(runtime.authEmulatorUrl);
  if (!loopback.has(page.hostname) || !loopback.has(address.hostname) ||
      address.protocol !== 'http:' || !address.port || address.username || address.password ||
      address.pathname !== '/' || address.search || address.hash)
    throw new Error('Firebase 에뮬레이터는 로컬 주소에서만 사용 가능합니다.');
  return { projectId: runtime.projectId, authEmulatorUrl: address.origin };
}

export function createEmulatorClient(runtime: EmulatorRuntime, pageOrigin: string, options: { memoryOnly?: boolean; namespace?: string } = {}) {
  const cfg = validateRuntime(runtime, pageOrigin);
  const namespace = options.namespace ?? 'nsc006-emulator';
  const apps = new Map<ClientRole, ReturnType<typeof initializeApp>>();
  const auths = new Map<ClientRole, Auth>();
  function auth(role: ClientRole): Auth {
    const existing = auths.get(role);
    if (existing) return existing;
    const app = initializeApp({ projectId: cfg.projectId, apiKey: 'demo-fake-key' }, namespace + ':' + role);
    apps.set(role, app);
    const instance = initializeAuth(app, { persistence: options.memoryOnly ? inMemoryPersistence : browserSessionPersistence });
    connectAuthEmulator(instance, cfg.authEmulatorUrl, { disableWarnings: true });
    auths.set(role, instance);
    return instance;
  }
  async function user(role: ClientRole) {
    const instance = auth(role);
    await instance.authStateReady();
    return instance.currentUser;
  }
  return {
    async ready() { await Promise.all([user('guest'), user('host')]); },
    signedIn(role: ClientRole) {
      const current = auth(role).currentUser;
      return !!current && (role === 'guest' ? current.isAnonymous : !current.isAnonymous);
    },
    async guestSignIn() {
      const instance = auth('guest');
      const current = await user('guest');
      if (current && !current.isAnonymous) await signOut(instance);
      if (!instance.currentUser) await signInAnonymously(instance);
      return instance.currentUser!.getIdToken();
    },
    async hostSignIn(email: string, password: string) {
      const instance = auth('host');
      await user('host');
      await signInWithEmailAndPassword(instance, email, password);
      return instance.currentUser!.getIdToken();
    },
    async token(role: ClientRole) {
      const current = await user(role);
      if (!current || (role === 'guest' ? !current.isAnonymous : current.isAnonymous)) return null;
      return current.getIdToken();
    },
    async logout(role: ClientRole) { await signOut(auth(role)); },
    async dispose() { await Promise.all([...apps.values()].map(deleteApp)); auths.clear(); apps.clear(); }
  };
}
