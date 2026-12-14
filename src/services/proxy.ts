const workerProxyUrl = import.meta.env.VITE_CORS_PROXY_URL;

export interface ProxyFetchResult {
    response: Response | null;
    status?: number;
}

export async function fetchViaProxyDetailed(url: string, timeoutMs = 5000): Promise<ProxyFetchResult> {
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
        return response.ok
            ? { response, status: response.status }
            : { response: null, status: response.status };
    } catch {
        clearTimeout(timeout);
        return { response: null };
    }
}

export async function fetchViaProxy(url: string, timeoutMs = 5000): Promise<Response | null> {
    const result = await fetchViaProxyDetailed(url, timeoutMs);
    return result.response;
}
