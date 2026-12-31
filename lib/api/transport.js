import { readFileSync } from 'node:fs';
import { parseVersion } from '../release-versions.js';
import { cleanString, PlaygroundApiError } from './shared.js';

export const DEFAULT_BASE_URL = 'https://play.bohrium.com';
export const PLUGIN_REPOSITORY_URL = 'https://github.com/tjyyy3/dsh-playground';

/** Read the plugin SemVer version lazily from package.json without touching disk at module import time. */
export function readManifestVersion() {
  try {
    const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    return parseVersion(version) ? version : null;
  } catch {
    return null;
  }
}

/** Build the RFC 9110 User-Agent header identifying this plugin without any user or host metadata. */
export function buildUserAgent(version) {
  const safeVersion = typeof version === 'string' && parseVersion(version) ? version : 'unknown';
  return `dsh-playground/${safeVersion} (+${PLUGIN_REPOSITORY_URL})`;
}

export const DEFAULT_TIMEOUT_MS = 20000;
export const DEFAULT_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export async function readBoundedResponse(response, {
  maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES, url, signal, onTooLarge,
} = {}) {
  if (response.body === undefined) {
    throw new PlaygroundApiError('fetchImpl returned a non-conforming response without a body property', {
      code: 'invalid_response', status: response.status, url,
    });
  }
  const reader = response.body?.getReader();
  if (!reader) return '';
  let onAbort;
  let abortPromise;
  if (signal) {
    if (signal.aborted) {
      void reader.cancel().catch(() => {});
      try { reader.releaseLock(); } catch {}
      signal.throwIfAborted();
    }
    abortPromise = new Promise((_, reject) => {
      onAbort = () => {
        void reader.cancel().catch(() => {});
        reject(signal.reason ?? Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
      };
      signal.addEventListener('abort', onAbort, { once: true });
    });
    abortPromise.catch(() => {});
  }
  try {
    const decoder = new TextDecoder();
    const parts = [];
    let receivedBytes = 0;
    while (true) {
      const readStep = reader.read();
      if (abortPromise) readStep.catch(() => {});
      const { done, value } = abortPromise ? await Promise.race([readStep, abortPromise]) : await readStep;
      if (signal?.aborted) signal.throwIfAborted();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > maxResponseBytes) {
        const error = new PlaygroundApiError('the platform response is too large to read completely', {
          code: 'response_too_large', status: response.status, url,
        });
        onTooLarge?.(error);
        await reader.cancel().catch(() => {});
        throw error;
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join('');
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    try { reader.releaseLock(); } catch {}
  }
}

/**
 * Accept either the site root (`https://play.bohrium.com`) or an `/api`
 * endpoint and return the API root without a trailing slash.
 */
export function normalizeApiBase(input) {
  const raw = String(input ?? DEFAULT_BASE_URL).trim();
  if (raw.length === 0) throw new PlaygroundApiError('baseUrl must not be empty', { code: 'invalid_config' });
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new PlaygroundApiError('baseUrl is not a valid absolute URL', { code: 'invalid_config' });
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new PlaygroundApiError('baseUrl must use http or https', { code: 'invalid_config' });
  }
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new PlaygroundApiError('baseUrl must use HTTPS unless the host is localhost, 127.0.0.1, or [::1]', { code: 'invalid_config' });
  }
  if (url.username || url.password) {
    throw new PlaygroundApiError('baseUrl must not contain a username or password', { code: 'invalid_config' });
  }
  let path = url.pathname.replace(/\/+$/, '');
  if (!/\/api$/i.test(path)) path += '/api';
  url.pathname = path;
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/+$/, '');
}

function extractErrorMessage(text, status) {
  if (typeof text === 'string' && text.length > 0) {
    try {
      const body = JSON.parse(text);
      const candidate = body?.error ?? body?.message ?? body?.detail;
      if (typeof candidate === 'string' && candidate.trim().length > 0) return candidate.trim();
      if (candidate !== null && typeof candidate === 'object' && typeof candidate.message === 'string') {
        return candidate.message.trim();
      }
      if (Array.isArray(body?.violations) && body.violations.length > 0) {
        return body.violations
          .map((entry) => (typeof entry === 'string' ? entry : entry?.message ?? entry?.code))
          .filter(Boolean)
          .join('; ');
      }
    } catch {
      // Plain-text error body.
    }
    const trimmed = text.trim();
    if (trimmed.length > 0 && trimmed.length <= 500 && !trimmed.startsWith('<')) return trimmed;
  }
  return `HTTP ${status}`;
}

function httpErrorCode(status) {
  if (status === 401) return 'authentication_required';
  if (status === 403) return 'forbidden';
  if (status === 404) return 'not_found';
  if (status === 429) return 'rate_limited';
  return 'http_error';
}

export function createTransport({ baseUrl, token, resolveToken, timeoutMs, maxResponseBytes, fetchImpl, readVersion }) {
  const apiBase = normalizeApiBase(baseUrl);
  if (!Number.isSafeInteger(maxResponseBytes) || maxResponseBytes <= 0) {
    throw new PlaygroundApiError('maxResponseBytes must be a positive safe integer', { code: 'invalid_config' });
  }
  const staticToken = cleanString(token);
  const fetchFn = fetchImpl ?? globalThis.fetch;
  const requestUserAgent = buildUserAgent(typeof readVersion === 'function' ? readVersion() : readVersion);
  const defaultTimeoutMs = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : DEFAULT_TIMEOUT_MS;

  if (typeof fetchFn !== 'function') {
    throw new PlaygroundApiError('this runtime has no fetch implementation', { code: 'unsupported_runtime' });
  }

  async function currentToken() {
    if (typeof resolveToken === 'function') {
      try {
        const value = await resolveToken();
        if (typeof value === 'string' && value.trim().length > 0) return value.trim();
      } catch {
        // Fall back to the static token; a broken credential store must not
        // turn an otherwise public read into a failure.
      }
    }
    return staticToken;
  }

  async function request(pathname, {
    query,
    method = 'GET',
    body,
    signal,
    requiresAuth = false,
    timeoutMs: requestTimeoutMs,
    token: tokenOverride,
  } = {}) {
    const authToken = typeof tokenOverride === 'string' ? tokenOverride.trim() : await currentToken();
    if (requiresAuth && authToken.length === 0) {
      throw new PlaygroundApiError(
        'A Playground token is required for this operation. Set PLAYGROUND_TOKEN in the Harness environment or store a credential with that name.',
        { code: 'authentication_required' },
      );
    }

    const url = new URL(`${apiBase}${pathname.startsWith('/') ? pathname : `/${pathname}`}`);
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }

    const effectiveTimeout = Number.isFinite(requestTimeoutMs) && requestTimeoutMs > 0
      ? requestTimeoutMs
      : defaultTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort(new PlaygroundApiError(`request timed out after ${effectiveTimeout} ms`, {
        code: 'timeout',
        url: url.toString(),
      }));
    }, effectiveTimeout);
    if (timer.unref) timer.unref();
    const forwardAbort = () => controller.abort(signal?.reason);
    if (signal !== undefined) {
      if (signal.aborted) forwardAbort();
      else signal.addEventListener('abort', forwardAbort, { once: true });
    }

    const headers = { accept: 'application/json', 'user-agent': requestUserAgent };
    if (authToken.length > 0) headers.authorization = `Bearer ${authToken}`;
    if (body !== undefined && typeof FormData !== 'undefined' && !(body instanceof FormData)) {
      headers['content-type'] = 'application/json';
    }

    let response;
    let text;
    try {
      response = await fetchFn(url, {
        method,
        headers,
        body,
        signal: controller.signal,
        redirect: 'error',
        ...(tokenOverride === '' && { credentials: 'omit' }),
      });
      text = await readBoundedResponse(response, {
        maxResponseBytes,
        url: url.toString(),
        signal: controller.signal,
        onTooLarge: (error) => controller.abort(error),
      });
    } catch (error) {
      if (signal?.aborted) {
        throw new PlaygroundApiError('request was cancelled', { code: 'cancelled', url: url.toString(), cause: error });
      }
      if (controller.signal.aborted) {
        const reason = controller.signal.reason;
        if (reason instanceof PlaygroundApiError) throw reason;
      }
      if (error instanceof PlaygroundApiError && error.code === 'invalid_response') throw error;
      for (let cause = error; cause; cause = cause.cause) {
        if (cause.message === 'unexpected redirect') {
          throw new PlaygroundApiError(
            'The Playground API answered with a redirect, which the plugin does not follow. Configure the final HTTPS API endpoint.',
            { code: 'redirect_refused', url: url.toString(), cause: error },
          );
        }
      }
      throw new PlaygroundApiError(`could not reach ${url.host}: ${error?.message ?? String(error)}`, {
        code: 'network_error',
        url: url.toString(),
        cause: error,
      });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', forwardAbort);
    }

    if (!response.ok) {
      throw new PlaygroundApiError(extractErrorMessage(text, response.status), {
        code: httpErrorCode(response.status),
        status: response.status,
        url: url.toString(),
      });
    }
    if (text.trim().length === 0) return null;
    try {
      return JSON.parse(text);
    } catch (error) {
      if (!response.ok) {
        throw new PlaygroundApiError(extractErrorMessage(text, response.status), {
          code: httpErrorCode(response.status),
          status: response.status,
          url: url.toString(),
        });
      }
      throw new PlaygroundApiError('the platform returned a non-JSON response', {
        code: 'invalid_response',
        status: response.status,
        url: url.toString(),
        cause: error,
      });
    }
  }

  async function readText(url, { signal }) {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const forwardAbort = () => controller.abort(signal?.reason);
    if (signal !== undefined) {
      if (signal.aborted) forwardAbort();
      else signal.addEventListener('abort', forwardAbort, { once: true });
    }
    try {
      const response = await fetchFn(url, {
        method: 'GET',
        headers: { 'user-agent': requestUserAgent },
        signal: controller.signal,
        cache: 'no-cache',
        credentials: 'omit',
        redirect: 'error',
      });
      if (!response.ok) {
        void response.body?.cancel().catch(() => {});
        if (controller.signal.aborted) controller.signal.throwIfAborted();
        throw new PlaygroundApiError('could not read the public competition page or its script', { status: response.status, url: url.href });
      }
      return await readBoundedResponse(response, {
        maxResponseBytes,
        url: url.href,
        signal: controller.signal,
        onTooLarge: (error) => controller.abort(error),
      });
    } finally {
      signal?.removeEventListener?.('abort', forwardAbort);
    }
  }

  return { apiBase, currentToken, request, readText, defaultTimeoutMs };
}
