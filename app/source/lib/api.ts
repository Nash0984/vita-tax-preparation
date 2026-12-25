/**
 * api.ts
 *
 * Small fetch wrapper for the VITA e-file API.
 *
 * - Always sends `credentials: 'include'` so the httpOnly session cookie is
 *   attached. We never store the session ourselves.
 * - Sends/receives JSON.
 * - Surfaces server errors in a consistent { error: { code, message } } shape
 *   as a thrown ApiError so callers can show a friendly message.
 */

export interface ApiErrorShape {
  code: string;
  message: string;
}

export class ApiError extends Error {
  code: string;
  status: number;
  /** Per-field problems from a 400 response, when the server sends them. */
  fields: Array<{ field: string; message: string }>;

  constructor(
    message: string,
    code: string,
    status: number,
    fields: Array<{ field: string; message: string }> = [],
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.fields = fields;
  }
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

const BASE_PATH = import.meta.env.BASE_URL.replace(/\/$/, '');

function withBasePath(path: string): string {
  if (!path.startsWith('/')) return path;
  return `${BASE_PATH}${path}` || '/';
}

function friendlyMessageForStatus(status: number): string {
  if (status === 401)
    return 'You are not signed in. Please sign in and try again.';
  if (status === 403) return 'You do not have permission to do this.';
  if (status === 404) return 'We could not find what you were looking for.';
  if (status === 429)
    return 'Too many attempts. Please wait a moment and try again.';
  if (status >= 500)
    return 'Something went wrong on our end. Please try again shortly.';
  return 'Something went wrong. Please try again.';
}

/**
 * Perform an API request. Returns parsed JSON (typed as T) on success.
 * Throws ApiError on any non-2xx response or network/parse failure.
 */
export async function apiRequest<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { method = 'GET', body, signal, headers = {} } = options;

  let response: Response;
  try {
    response = await fetch(withBasePath(path), {
      method,
      credentials: 'include',
      signal,
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiError(
      'We could not reach the server. Please check your connection and try again.',
      'network_error',
      0,
    );
  }

  // Attempt to parse JSON body (may be empty).
  let data: unknown = undefined;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = undefined;
    }
  }

  if (!response.ok) {
    const errObj =
      data && typeof data === 'object' && 'error' in data
        ? (data as { error?: Partial<ApiErrorShape> }).error
        : undefined;
    const code = errObj?.code || `http_${response.status}`;
    const message =
      errObj?.message || friendlyMessageForStatus(response.status);
    const rawFields = (errObj as { fields?: unknown } | undefined)?.fields;
    const fields = Array.isArray(rawFields)
      ? rawFields.filter(
          (f): f is { field: string; message: string } =>
            !!f &&
            typeof (f as { field?: unknown }).field === 'string' &&
            typeof (f as { message?: unknown }).message === 'string',
        )
      : [];
    throw new ApiError(message, code, response.status, fields);
  }

  return data as T;
}

/** Perform an authenticated request for a binary download. */
export async function apiDownload(
  path: string,
  opts: Omit<RequestOptions, 'method' | 'body'> = {},
): Promise<Blob> {
  let response: Response;
  try {
    response = await fetch(withBasePath(path), {
      method: 'GET',
      credentials: 'include',
      signal: opts.signal,
      headers: {
        Accept: 'application/pdf',
        ...opts.headers,
      },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiError(
      'We could not reach the server. Please check your connection and try again.',
      'network_error',
      0,
    );
  }

  if (!response.ok) {
    let message = friendlyMessageForStatus(response.status);
    let code = `http_${response.status}`;
    try {
      const data = (await response.json()) as {
        error?: Partial<ApiErrorShape>;
      };
      code = data.error?.code || code;
      message = data.error?.message || message;
    } catch {
      // Keep the status-based message for a non-JSON error response.
    }
    throw new ApiError(message, code, response.status);
  }
  return response.blob();
}

export const api = {
  get: <T = unknown>(
    path: string,
    opts?: Omit<RequestOptions, 'method' | 'body'>,
  ) => apiRequest<T>(path, { ...opts, method: 'GET' }),
  post: <T = unknown>(
    path: string,
    body?: unknown,
    opts?: Omit<RequestOptions, 'method' | 'body'>,
  ) => apiRequest<T>(path, { ...opts, method: 'POST', body }),
  put: <T = unknown>(
    path: string,
    body?: unknown,
    opts?: Omit<RequestOptions, 'method' | 'body'>,
  ) => apiRequest<T>(path, {...opts, method: 'PUT', body}),
  patch: <T = unknown>(
    path: string,
    body?: unknown,
    opts?: Omit<RequestOptions, 'method' | 'body'>,
  ) => apiRequest<T>(path, { ...opts, method: 'PATCH', body }),
  delete: <T = unknown>(
    path: string,
    opts?: Omit<RequestOptions, 'method' | 'body'>,
  ) => apiRequest<T>(path, { ...opts, method: 'DELETE' }),
  download: (path: string, opts?: Omit<RequestOptions, 'method' | 'body'>) =>
    apiDownload(path, opts),
};

/** Best-effort extraction of a human-readable message from any thrown value. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Something went wrong. Please try again.';
}
