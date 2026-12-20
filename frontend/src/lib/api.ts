export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  (typeof window !== 'undefined'
    ? `${window.location.protocol}//${window.location.hostname}:3000/api/v1`
    : 'http://localhost:3000/api/v1');

export type PortalRole =
  | 'HQ_SUPER_ADMIN'
  | 'BRANCH_ADMIN'
  | 'TEACHER'
  | 'STAFF'
  | 'ACCOUNTANT'
  | 'PARENT'
  | 'STUDENT';

export interface DevSession {
  orgId: string;
  branchId: string;
  userId: string;
  role: PortalRole;
  fullName?: string;
  parentRelation?: 'FATHER' | 'MOTHER' | 'GUARDIAN';
  token?: string;
  refreshToken?: string;
}

const DEFAULT_SESSION: DevSession = {
  orgId: '00000000-0000-0000-0000-000000000001',
  branchId: '00000000-0000-0000-0000-000000000002',
  userId: '00000000-0000-0000-0000-000000000003',
  role: 'BRANCH_ADMIN',
};

export function getSession(): DevSession {
  if (typeof window === 'undefined') return DEFAULT_SESSION;
  try {
    const raw = window.localStorage.getItem('xorbay_session');
    return raw ? { ...DEFAULT_SESSION, ...JSON.parse(raw) } : DEFAULT_SESSION;
  } catch {
    return DEFAULT_SESSION;
  }
}

export function setSession(patch: Partial<DevSession>) {
  if (typeof window === 'undefined') return;
  const next = { ...getSession(), ...patch };
  window.localStorage.setItem('xorbay_session', JSON.stringify(next));
}

let inFlightRefresh: Promise<{ token: string | null; unauthorized: boolean }> | null = null;
let lastFailedRefreshToken: string | null = null;

function isTokenExpiringSoon(token: string, bufferSeconds = 60): boolean {
  try {
    const base64 = token.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
    if (!base64) return false;
    const payload = JSON.parse(atob(base64)) as { exp?: number };
    if (typeof payload.exp !== 'number') return false;
    return payload.exp - Math.floor(Date.now() / 1000) <= bufferSeconds;
  } catch {
    return false;
  }
}

async function refreshAccessToken(
  staleToken?: string,
): Promise<{ token: string | null; unauthorized: boolean }> {
  if (typeof window === 'undefined') return { token: null, unauthorized: false };

  const current = getSession();
  if (staleToken && current.token && current.token !== staleToken) {
    return { token: current.token, unauthorized: false };
  }

  if (inFlightRefresh) return inFlightRefresh;

  if (!current.refreshToken) {
    return { token: null, unauthorized: true };
  }

  if (lastFailedRefreshToken === current.refreshToken) {
    return { token: null, unauthorized: true };
  }

  inFlightRefresh = (async () => {
    try {
      const latest = getSession();
      if (staleToken && latest.token && latest.token !== staleToken) {
        return { token: latest.token, unauthorized: false };
      }
      if (!latest.refreshToken) {
        return { token: null, unauthorized: true };
      }

      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: latest.refreshToken }),
      });

      if (res.status === 401) {
        // Another tab may have already rotated the refresh token in localStorage
        const after = getSession();
        if (after.token && after.token !== staleToken && after.refreshToken !== latest.refreshToken) {
          return { token: after.token, unauthorized: false };
        }
        lastFailedRefreshToken = latest.refreshToken;
        return { token: null, unauthorized: true };
      }

      if (!res.ok) {
        return { token: null, unauthorized: false };
      }

      const data = (await res.json()) as { access_token?: string; refresh_token?: string };
      if (!data.access_token) {
        return { token: null, unauthorized: false };
      }

      setSession({
        token: data.access_token,
        ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
      });
      return { token: data.access_token, unauthorized: false };
    } catch {
      return { token: null, unauthorized: false };
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { roleOverride?: PortalRole } = {},
): Promise<T> {
  const session = getSession();
  const isAuthEndpoint =
    path.startsWith('/auth/refresh') ||
    path.startsWith('/auth/login') ||
    path.startsWith('/auth/otp') ||
    path.startsWith('/auth/change-password');

  let activeSessionToken = session.token;
  if (
    activeSessionToken &&
    session.refreshToken &&
    !isAuthEndpoint &&
    typeof window !== 'undefined' &&
    isTokenExpiringSoon(activeSessionToken)
  ) {
    const proactive = await refreshAccessToken(activeSessionToken);
    if (proactive.token) {
      activeSessionToken = proactive.token;
    }
  }

  const buildHeaders = (tokenOverride?: string) => {
    const headers = new Headers(options.headers);
    if (options.body !== undefined && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    const activeToken = tokenOverride ?? activeSessionToken;
    if (activeToken) {
      headers.set('Authorization', `Bearer ${activeToken}`);
    } else {
      headers.set('x-org-id', session.orgId);
      headers.set('x-branch-id', session.branchId);
      headers.set('x-user-id', session.userId);
      headers.set('x-role', options.roleOverride ?? session.role);
    }
    return headers;
  };

  let res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: buildHeaders(),
  });

  let refreshUnauthorized = false;

  if (
    res.status === 401 &&
    activeSessionToken &&
    !isAuthEndpoint &&
    typeof window !== 'undefined'
  ) {
    const refreshed = await refreshAccessToken(activeSessionToken);
    refreshUnauthorized = refreshed.unauthorized;
    if (refreshed.token) {
      activeSessionToken = refreshed.token;
      res = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: buildHeaders(refreshed.token),
      });
    }
  }

  if (!res.ok) {
    if (
      res.status === 401 &&
      activeSessionToken &&
      !isAuthEndpoint &&
      refreshUnauthorized &&
      typeof window !== 'undefined'
    ) {
      window.localStorage.removeItem('xorbay_session');
      if (!window.location.pathname.startsWith('/login')) {
        window.location.href = '/login';
      }
      throw new Error('Session expired. Please sign in again.');
    }
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.message || 'Something went wrong. Please try again.');
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const MAX_MEDIA_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

export const ALLOWED_MEDIA_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-m4v',
] as const;

export function validateMediaFile(file: File): { kind: 'PHOTO' | 'VIDEO'; contentType: string } {
  const mime = (file.type || '').toLowerCase();
  const isImage = mime.startsWith('image/');
  const isVideo = mime.startsWith('video/');

  if (!isImage && !isVideo) {
    throw new Error('Only image and video files are allowed (PDFs and documents are not supported).');
  }

  if (file.size > MAX_MEDIA_FILE_BYTES) {
    throw new Error('File size exceeds the 50 MB maximum limit.');
  }

  const inferredKind: 'PHOTO' | 'VIDEO' = isVideo ? 'VIDEO' : 'PHOTO';
  const contentType = (ALLOWED_MEDIA_MIME_TYPES as readonly string[]).includes(mime)
    ? mime
    : inferredKind === 'VIDEO'
      ? 'video/mp4'
      : 'image/jpeg';

  return { kind: inferredKind, contentType };
}

export async function uploadMediaFile(
  file: File,
  kind?: 'PHOTO' | 'VIDEO',
  roleOverride?: PortalRole,
): Promise<{ media_id: string; signed_url: string }> {
  const validated = validateMediaFile(file);
  const inferredKind: 'PHOTO' | 'VIDEO' = kind ?? validated.kind;
  const contentType = validated.contentType;

  const init = await apiFetch<{
    media_id: string;
    upload_url: string;
    expires_in_seconds: number;
  }>('/media/upload-url', {
    method: 'POST',
    roleOverride,
    body: JSON.stringify({
      filename: file.name,
      kind: inferredKind,
      content_type: contentType,
      file_size: file.size,
    }),
  });

  let directPutOk = false;
  let directPutStatus = 0;
  try {
    const putRes = await fetch(init.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
      body: file,
    });
    directPutOk = putRes.ok;
    directPutStatus = putRes.status;
  } catch {
    // Direct S3/R2 PUT failed (e.g. CORS or network restriction) -> fall back to backend upload proxy
    directPutOk = false;
  }

  if (!directPutOk) {
    try {
      const proxied = await apiFetch<{
        media_id: string;
        status: string;
        signed_url: string;
      }>(`/media/${init.media_id}/upload`, {
        method: 'PUT',
        roleOverride,
        headers: { 'Content-Type': contentType },
        body: file,
      });
      return {
        media_id: proxied.media_id,
        signed_url: proxied.signed_url,
      };
    } catch (proxyErr) {
      if (directPutStatus) {
        throw new Error(`Media upload failed (${directPutStatus}).`);
      }
      throw proxyErr;
    }
  }

  const completed = await apiFetch<{
    media_id: string;
    status: string;
    signed_url: string;
  }>(`/media/${init.media_id}/complete`, {
    method: 'POST',
    roleOverride,
    body: JSON.stringify({}),
  });

  return {
    media_id: completed.media_id,
    signed_url: completed.signed_url,
  };
}
