// Read-only projector capability handed from the instructor screen to a separate
// projector display, either by link (token in the URL fragment, never sent in a
// request line) or by a 6-digit pairing code typed on the projector. The token is
// kept in sessionStorage and removed from the address bar at once. It reads the
// projector view of one session and nothing else. `preview` marks the AI Studio
// demo server routes (/api/v1/preview/projector/...).
export const PROJECTOR_CAPABILITY_KEY = 'nsc006-projector-capability';
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export interface ProjectorCapability { token: string; preview: boolean; }

function store(win: Window, cap: ProjectorCapability): void {
  try { win.sessionStorage.setItem(PROJECTOR_CAPABILITY_KEY, JSON.stringify(cap)); } catch { /* ignore */ }
}

export function saveProjectorCapability(cap: ProjectorCapability, win: Window | undefined = globalThis.window): void {
  if (win && TOKEN_RE.test(cap.token)) store(win, { token: cap.token, preview: Boolean(cap.preview) });
}

export function takeProjectorCapability(win: Window | undefined = globalThis.window): ProjectorCapability | null {
  if (!win || win.location.pathname !== '/projector') return null;
  const params = new URLSearchParams(win.location.hash.replace(/^#/, ''));
  const fromHash = params.get('pt') ?? params.get('pp');
  if (fromHash !== null) {
    try { win.history.replaceState(null, '', win.location.pathname); } catch { /* ignore */ }
    if (!TOKEN_RE.test(fromHash)) return null;
    const cap = { token: fromHash, preview: params.has('pp') };
    store(win, cap);
    return cap;
  }
  try {
    const raw = win.sessionStorage.getItem(PROJECTOR_CAPABILITY_KEY);
    const cap = raw ? JSON.parse(raw) : null;
    return cap && typeof cap.token === 'string' && TOKEN_RE.test(cap.token) ? { token: cap.token, preview: Boolean(cap.preview) } : null;
  } catch {
    return null;
  }
}

export function dropProjectorCapability(win: Window | undefined = globalThis.window): void {
  try { win?.sessionStorage.removeItem(PROJECTOR_CAPABILITY_KEY); } catch { /* ignore */ }
}

export function projectorLink(origin: string, token: string, preview = false): string {
  return origin + '/projector#' + (preview ? 'pp=' : 'pt=') + token;
}
