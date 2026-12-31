/**
 * Server-side Firebase Auth Emulator token verifier & instructor allowlist resolver.
 * Never trusts client-supplied uid/role headers; always derives identity from verified ID token.
 */
import { GameError } from './game.mjs';

export function createFirebaseAuthVerifier({ auth, isInstructorAllowed, checkRevoked = true }) {
  if (!auth || typeof auth.verifyIdToken !== 'function') {
    throw new Error('Firebase Auth Admin instance with verifyIdToken is required.');
  }
  if (typeof isInstructorAllowed !== 'function') {
    throw new Error('isInstructorAllowed(uid) resolver is required.');
  }

  return async function verifyBearerToken(req) {
    const rawHeader = String(req.headers?.authorization ?? '');
    if (!rawHeader.startsWith('Bearer ')) {
      throw new GameError('UNAUTHENTICATED', '인증이 만료되었습니다.', 401);
    }
    const idToken = rawHeader.slice(7).trim();
    if (!idToken || idToken.length > 8192) {
      throw new GameError('UNAUTHENTICATED', '인증이 만료되었습니다.', 401);
    }

    let decoded;
    try {
      decoded = await auth.verifyIdToken(idToken, checkRevoked);
    } catch {
      throw new GameError('UNAUTHENTICATED', '인증이 만료되었습니다.', 401);
    }

    const uid = decoded?.uid;
    if (typeof uid !== 'string' || !uid) {
      throw new GameError('UNAUTHENTICATED', '인증이 만료되었습니다.', 401);
    }

    const provider = decoded?.firebase?.sign_in_provider ?? '';
    const isAnonymous = provider === 'anonymous';
    let allowedInstructor = false;
    if (!isAnonymous) {
      allowedInstructor = Boolean(await isInstructorAllowed(uid));
    }

    return {
      uid,
      t: uid,
      tokenHash: `fb:${uid}`,
      role: allowedInstructor ? 'host' : 'guest',
      isAnonymous,
      email: typeof decoded.email === 'string' ? decoded.email : null,
    };
  };
}
