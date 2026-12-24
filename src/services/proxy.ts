export const DEFAULT_FALLBACK_PROXIES = [
    'https://api.codetabs.com/v1/proxy?quest=',
    'https://api.allorigins.win/raw?url=',
] as const;

export interface ProxyFetchResult {
    response: Response | null;
    status?: number;
}

export interface FallbackFetchOptions {
    timeoutMs?: number;
    fallbackTimeoutMs?: number;
    fallbackProxies?: readonly string[];
    fallbackOnWorker403?: boolean;
    workerFetch?: (url: string, timeoutMs?: number) => Promise<ProxyFetchResult>;
}

export interface JsonFallbackFetchOptions<T = any> extends FallbackFetchOptions {
    unwrapAllOrigins?: boolean;
    validateJson?: (json: T) => boolean;
}

const WORKER_STATUS_TTL_MS = 5_000;
const MAX_WORKER_STATUS_CACHE = 60;
const lastWorkerStatusByUrl = new Map<string, { status: number; at: number }>();

function recordWorkerStatus(url: string, status: number): void {
    const now = Date.now();
    for (const [key, entry] of lastWorkerStatusByUrl) {
        if (now - entry.at > WORKER_STATUS_TTL_MS) {
            lastWorkerStatusByUrl.delete(key);
        }
    }
    if (lastWorkerStatusByUrl.size >= MAX_WORKER_STATUS_CACHE) {
        const oldestKey = lastWorkerStatusByUrl.keys().next().value;
        if (oldestKey !== undefined) {
            lastWorkerStatusByUrl.delete(oldestKey);
        }
    }
    lastWorkerStatusByUrl.set(url, { status, at: now });
}

export function consumeLastWorkerStatus(url: string): number | undefined {
    const entry = lastWorkerStatusByUrl.get(url);
    if (!entry) return undefined;
    lastWorkerStatusByUrl.delete(url);
    if (Date.now() - entry.at > WORKER_STATUS_TTL_MS) {
        return undefined;
    }
    return entry.status;
}

export async function fetchViaProxyDetailed(url: string, timeoutMs = 5000): Promise<ProxyFetchResult> {
    const workerProxyUrl = import.meta.env.VITE_CORS_PROXY_URL;
    if (!workerProxyUrl) return { response: null };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(workerProxyUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url }),
            signal: controller.signal,
        });
        clearTimeout(timeout);
        if (response.ok) {
            lastWorkerStatusByUrl.delete(url);
            return { response, status: response.status };
        }
        if (typeof response.status === 'number') {
            recordWorkerStatus(url, response.status);
        }
        return { response: null, status: response.status };
    } catch {
        clearTimeout(timeout);
        return { response: null };
    }
}

export async function fetchViaProxy(url: string, timeoutMs = 5000): Promise<Response | null> {
    const result = await fetchViaProxyDetailed(url, timeoutMs);
    return result.response;
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response | null> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, { signal: controller.signal });
        clearTimeout(timeout);
        return response;
    } catch {
        clearTimeout(timeout);
        return null;
    }
}

async function readResponseText(response: Response): Promise<string | null> {
    try {
        if (typeof response.text === 'function') {
            return await response.text();
        }
        if (typeof response.json === 'function') {
            const parsed = await response.json();
            return parsed === undefined ? null : JSON.stringify(parsed);
        }
    } catch {
        return null;
    }
    return null;
}

function isRateLimitedBody(text: string): boolean {
    return text.length < 2000 && (text.includes('Too many requests') || text.includes('rate limit'));
}

function isUpstreamAuthJson(json: any): boolean {
    return json?.finance?.error?.code === 'Unauthorized';
}

async function executeWithProxyFallback<T>(
    url: string,
    options: FallbackFetchOptions | undefined,
    parseText: (text: string) => { value?: T; authError?: boolean },
): Promise<{ value: T | null; authError?: boolean }> {
    const timeoutMs = options?.timeoutMs ?? 5000;
    const fallbackTimeoutMs = options?.fallbackTimeoutMs ?? Math.min(timeoutMs, 3500);
    const fallbackProxies = options?.fallbackProxies ?? DEFAULT_FALLBACK_PROXIES;
    const workerFetch = options?.workerFetch ?? fetchViaProxyDetailed;

    try {
        const workerResult = await workerFetch(url, timeoutMs);
        if (workerResult.status === 401 || (workerResult.status === 403 && !options?.fallbackOnWorker403)) {
            return { value: null, authError: true };
        }
        if (workerResult.status === 404 || workerResult.status === 422) {
            return { value: null };
        }
        if (workerResult.response) {
            const text = await readResponseText(workerResult.response);
            if (text && !isRateLimitedBody(text)) {
                const parsed = parseText(text);
                if (parsed.authError) return { value: null, authError: true };
                if (parsed.value !== undefined) return { value: parsed.value };
            }
        }
    } catch {
        // Fall back to public proxies when worker fails or is unavailable
    }

    for (const prefix of fallbackProxies) {
        const fullUrl = prefix ? `${prefix}${encodeURIComponent(url)}` : url;
        const res = await fetchWithTimeout(fullUrl, fallbackTimeoutMs);
        if (!res) continue;
        if (res.status === 401 || res.status === 403) {
            return { value: null, authError: true };
        }
        if (!res.ok) continue;

        const text = await readResponseText(res);
        if (!text || isRateLimitedBody(text)) continue;

        const parsed = parseText(text);
        if (parsed.authError) return { value: null, authError: true };
        if (parsed.value !== undefined) return { value: parsed.value };
    }

    return { value: null };
}

export async function fetchTextWithFallback(
    url: string,
    options?: FallbackFetchOptions,
): Promise<{ text: string | null; authError?: boolean }> {
    const res = await executeWithProxyFallback<string>(url, options, (text) => ({ value: text }));
    return {
        text: res.value,
        ...(res.authError ? { authError: true } : {}),
    };
}

export async function fetchJsonWithFallback<T = any>(
    url: string,
    options?: JsonFallbackFetchOptions<T>,
): Promise<{ data: T | null; authError?: boolean }> {
    const unwrapAllOrigins = options?.unwrapAllOrigins ?? true;
    const validateJson = options?.validateJson;

    const res = await executeWithProxyFallback<T>(url, options, (text) => {
        try {
            let parsed: any = JSON.parse(text);
            if (unwrapAllOrigins && parsed && typeof parsed.contents === 'string') {
                try {
                    parsed = JSON.parse(parsed.contents);
                } catch {
                    // Keep outer object if nested contents is not JSON
                }
            }
            if (isUpstreamAuthJson(parsed)) {
                return { authError: true };
            }
            if (validateJson && !validateJson(parsed)) {
                return {};
            }
            return { value: parsed as T };
        } catch {
            return {};
        }
    });

    return {
        data: res.value,
        ...(res.authError ? { authError: true } : {}),
    };
}
