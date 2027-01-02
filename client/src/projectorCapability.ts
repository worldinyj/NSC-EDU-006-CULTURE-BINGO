// Read-only projector capability handed from the instructor screen to a separate
// projector display. The token travels in the URL fragment (never sent to the
// server in a request line), is moved to sessionStorage and removed from the
// address bar at once. It reads the projector view of one session and nothing else.
export const PROJECTOR_CAPABILITY_KEY = 'nsc006-projector-capability';
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export function takeProjectorCapability(win: Window | undefined = globalThis.window): string | null {
  if (!win || win.location.pathname !== '/projector') return null;
  const hash = win.location.hash.replace(/^#/, '');
  const fromHash = new URLSearchParams(hash).get('pt');
  if (fromHash !== null) {
    try { win.history.replaceState(null, '', win.location.pathname); } catch { /* ignore */ }
    if (!TOKEN_RE.test(fromHash)) return null;
    try { win.sessionStorage.setItem(PROJECTOR_CAPABILITY_KEY, fromHash); } catch { /* ignore */ }
    return fromHash;
  }
  try {
    const stored = win.sessionStorage.getItem(PROJECTOR_CAPABILITY_KEY);
    return stored && TOKEN_RE.test(stored) ? stored : null;
  } catch {
    return null;
  }
}

export function dropProjectorCapability(win: Window | undefined = globalThis.window): void {
  try { win?.sessionStorage.removeItem(PROJECTOR_CAPABILITY_KEY); } catch { /* ignore */ }
}

export function projectorLink(origin: string, token: string): string {
  return origin + '/projector#pt=' + token;
}
