import type { RuntimeConfig } from '../types/api';

export class ApiError extends Error {
  code?: string;
  status?: number;

  constructor(message: string, code?: string, status?: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT';
  data?: unknown;
  token?: string | null;
  signal?: AbortSignal;
}

export interface ClientTransport {
  getRuntime(signal?: AbortSignal): Promise<RuntimeConfig>;
  api<T>(path: string, options?: RequestOptions): Promise<T>;
  previewApi<T>(path: string, options?: RequestOptions): Promise<T>;
  fetchQrBlob(sid: string, token: string, format?: 'svg' | 'png', signal?: AbortSignal): Promise<Blob>;
  fetchProjectorQrBlob?(token: string, signal?: AbortSignal): Promise<Blob>;
}

interface JsonErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
  };
}

export function createTransport(options: { fetchImpl?: typeof fetch } = {}): ClientTransport {
  const fetchFn = options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => globalThis.fetch(...args));

  async function requestJson<T>(
    url: string,
    defaultErrorMsg: string,
    req: RequestOptions = {},
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (req.token) {
      headers.Authorization = `Bearer ${req.token}`;
    }
    const hasBody = req.data !== undefined && req.data !== null;
    if (hasBody) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await fetchFn(url, {
      method: req.method ?? 'GET',
      headers,
      signal: req.signal,
      ...(hasBody ? { body: JSON.stringify(req.data) } : {}),
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      if (!response.ok) {
        throw new ApiError(defaultErrorMsg, undefined, response.status);
      }
      throw new ApiError('응답 형식을 해석할 수 없습니다.', 'INVALID_RESPONSE', response.status);
    }

    if (!response.ok) {
      const errObj = (payload as JsonErrorEnvelope | null)?.error;
      throw new ApiError(errObj?.message || defaultErrorMsg, errObj?.code, response.status);
    }

    return payload as T;
  }

  return {
    async getRuntime(signal?: AbortSignal): Promise<RuntimeConfig> {
      const response = await fetchFn('/api/v1/runtime', { signal });
      if (!response || !response.ok) {
        throw new ApiError('런타임 설정을 확인할 수 없습니다.', 'RUNTIME_ERROR', response?.status);
      }
      return (await response.json()) as RuntimeConfig;
    },

    api<T>(path: string, req?: RequestOptions): Promise<T> {
      return requestJson<T>(`/api/v1${path}`, '요청 실패', req);
    },

    previewApi<T>(path: string, req?: RequestOptions): Promise<T> {
      return requestJson<T>(`/api/v1/preview${path}`, '미리보기 요청 실패', req);
    },

    async fetchQrBlob(
      sid: string,
      token: string,
      format: 'svg' | 'png' = 'svg',
      signal?: AbortSignal,
    ): Promise<Blob> {
      const response = await fetchFn(`/api/v1/sessions/${sid}/qr?format=${format}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal,
      });
      if (!response.ok) {
        throw new ApiError('QR 생성에 실패했습니다.', 'QR_UNAVAILABLE', response.status);
      }
      return response.blob();
    },

    async fetchProjectorQrBlob(token: string, signal?: AbortSignal): Promise<Blob> {
      const response = await fetchFn('/api/v1/projector/qr?format=svg', {
        headers: { Authorization: `Bearer ${token}` },
        signal,
      });
      if (!response.ok) {
        throw new ApiError('QR 생성에 실패했습니다.', 'QR_UNAVAILABLE', response.status);
      }
      return response.blob();
    },
  };
}
