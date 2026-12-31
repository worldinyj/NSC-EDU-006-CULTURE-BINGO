import type { ClientRole, EmulatorRuntime } from '../../firebase-auth';
import type { AuthMode, Role, RuntimeConfig } from '../types/api';

export interface EmulatorAuthClient {
  ready(): Promise<void>;
  signedIn(role: ClientRole): boolean;
  guestSignIn(): Promise<string>;
  hostSignIn(email: string, password: string): Promise<string>;
  token(role: ClientRole): Promise<string | null>;
  logout(role: ClientRole): Promise<void>;
  dispose(): Promise<void>;
}

export interface EmulatorAuthModule {
  createEmulatorClient(
    runtime: EmulatorRuntime,
    pageOrigin: string,
    options?: { memoryOnly?: boolean; namespace?: string },
  ): EmulatorAuthClient;
}

export type LoadEmulatorAuthModule = () => Promise<EmulatorAuthModule>;

export function mapUiRoleToAuthRole(role: Role): ClientRole {
  return role === 'player' ? 'guest' : 'host';
}

export function storageKeyFor(authRole: ClientRole, suffix: 'token' | 'sid'): string {
  return `nsc006:${authRole}:${suffix}`;
}

export function defaultLoadEmulatorAuthModule(): Promise<EmulatorAuthModule> {
  // Reuses the compiled client/firebase-auth.ts bundle served strictly from 'self'
  const modulePath = '/client/firebase-auth.js';
  return import(/* @vite-ignore */ modulePath) as Promise<EmulatorAuthModule>;
}

export interface AuthController {
  readonly mode: AuthMode;
  initialize(runtime: RuntimeConfig, pageOrigin: string): Promise<AuthMode>;
  isSignedIn(authRole: ClientRole): boolean;
  getBearerToken(authRole: ClientRole): Promise<string | null>;
  setLocalToken(authRole: ClientRole, token: string): void;
  guestSignInEmulator(): Promise<string>;
  hostSignInEmulator(email: string, password: string): Promise<string>;
  clearAuth(authRole: ClientRole): Promise<void>;
  getStoredSid(authRole: ClientRole): string | null;
  setStoredSid(authRole: ClientRole, sid: string): void;
  clearStoredSid(authRole: ClientRole): void;
  dispose(): Promise<void>;
}

export function createAuthController(options: {
  storage?: Storage;
  loadEmulatorAuthModule?: LoadEmulatorAuthModule;
} = {}): AuthController {
  const getStorage = () => options.storage ?? globalThis.sessionStorage;
  const loadModule = options.loadEmulatorAuthModule ?? defaultLoadEmulatorAuthModule;

  let mode: AuthMode = 'pending';
  let emulatorClient: EmulatorAuthClient | null = null;

  return {
    get mode(): AuthMode {
      return mode;
    },

    async initialize(runtime: RuntimeConfig, pageOrigin: string): Promise<AuthMode> {
      if (runtime.authMode === 'firebase_emulator') {
        if (!runtime.projectId || !runtime.authEmulatorUrl) {
          mode = 'error';
          emulatorClient = null;
          throw new Error('Firebase 에뮬레이터 설정이 불완전합니다.');
        }
        const mod = await loadModule();
        const client = mod.createEmulatorClient(
          {
            authMode: 'firebase_emulator',
            projectId: runtime.projectId,
            authEmulatorUrl: runtime.authEmulatorUrl,
          },
          pageOrigin,
        );
        await client.ready();
        emulatorClient = client;
        mode = 'firebase_emulator';
        return mode;
      }

      if (!runtime.authMode) {
        emulatorClient = null;
        mode = 'local';
        return mode;
      }

      emulatorClient = null;
      mode = 'error';
      throw new Error('지원하지 않는 인증 설정입니다.');
    },

    isSignedIn(authRole: ClientRole): boolean {
      if (mode === 'firebase_emulator') {
        return Boolean(emulatorClient?.signedIn(authRole));
      }
      if (mode === 'local') {
        return Boolean(getStorage().getItem(storageKeyFor(authRole, 'token')));
      }
      return false;
    },

    async getBearerToken(authRole: ClientRole): Promise<string | null> {
      if (mode === 'firebase_emulator') {
        return (await emulatorClient?.token(authRole)) ?? null;
      }
      if (mode === 'local') {
        return getStorage().getItem(storageKeyFor(authRole, 'token'));
      }
      return null;
    },

    setLocalToken(authRole: ClientRole, token: string): void {
      getStorage().setItem(storageKeyFor(authRole, 'token'), token);
    },

    async guestSignInEmulator(): Promise<string> {
      if (mode !== 'firebase_emulator' || !emulatorClient) {
        throw new Error('인증 초기화를 기다려 주세요.');
      }
      return emulatorClient.guestSignIn();
    },

    async hostSignInEmulator(email: string, password: string): Promise<string> {
      if (mode !== 'firebase_emulator' || !emulatorClient) {
        throw new Error('인증 초기화를 기다려 주세요.');
      }
      return emulatorClient.hostSignIn(email, password);
    },

    async clearAuth(authRole: ClientRole): Promise<void> {
      if (mode === 'firebase_emulator' && emulatorClient) {
        await emulatorClient.logout(authRole);
      } else {
        getStorage().removeItem(storageKeyFor(authRole, 'token'));
      }
    },

    getStoredSid(authRole: ClientRole): string | null {
      return getStorage().getItem(storageKeyFor(authRole, 'sid'));
    },

    setStoredSid(authRole: ClientRole, sid: string): void {
      getStorage().setItem(storageKeyFor(authRole, 'sid'), sid);
    },

    clearStoredSid(authRole: ClientRole): void {
      getStorage().removeItem(storageKeyFor(authRole, 'sid'));
    },

    async dispose(): Promise<void> {
      if (emulatorClient) {
        const current = emulatorClient;
        emulatorClient = null;
        await current.dispose();
      }
    },
  };
}
