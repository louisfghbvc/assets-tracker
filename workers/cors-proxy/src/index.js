/**
 * AssetTracker CORS Proxy Worker
 *
 * Hardened Cloudflare Worker acting as a scoped CORS proxy for AssetTracker:
 * - Restricts proxied targets to an explicit HTTPS allowlist of financial data providers
 * - Restricts browser CORS access to verified AssetTracker origins + localhost dev
 */

export const ALLOWED_TARGET_HOSTS = new Set([
    'query1.finance.yahoo.com',
    'query2.finance.yahoo.com',
    'feeds.finance.yahoo.com',
    'finance.yahoo.com',
    'tw.stock.yahoo.com',
    'news-mediator.tradingview.com',
    'news-headlines.tradingview.com',
    'scanner.tradingview.com',
    'tw.tradingview.com',
    'www.tradingview.com',
    'mis.twse.com.tw',
    'www.twse.com.tw',
    'openapi.twse.com.tw',
    'www.tpex.org.tw',
    'news.google.com',
    'open.er-api.com',
    'api.pionex.com',
    'api.bitopro.com',
]);

const STATIC_ALLOWED_ORIGINS = new Set([
    'https://louisfghbvc.github.io',
    'tauri://localhost',
    'https://tauri.localhost',
    'capacitor://localhost',
]);

const LOCAL_DEV_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

export function isAllowedTargetUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return false;
    }
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return ALLOWED_TARGET_HOSTS.has(parsed.hostname.toLowerCase());
}

export function isAllowedOrigin(origin, env) {
    if (!origin) return true;
    const normalized = String(origin).trim();
    if (!normalized) return true;
    if (STATIC_ALLOWED_ORIGINS.has(normalized)) return true;
    if (LOCAL_DEV_ORIGIN_RE.test(normalized)) return true;

    const extra = typeof env?.ALLOWED_ORIGINS === 'string'
        ? env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)
        : [];
    return extra.includes(normalized);
}

export function buildCorsHeaders(origin) {
    const headers = {
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': '*',
        'Vary': 'Origin',
    };
    if (origin) {
        headers['Access-Control-Allow-Origin'] = origin;
    }
    return headers;
}

function jsonResponse(payload, status, origin) {
    return new Response(JSON.stringify(payload), {
        status,
        headers: {
            ...buildCorsHeaders(origin),
            'Content-Type': 'application/json',
        },
    });
}

function handlePreflight(origin) {
    return new Response(null, {
        status: 204,
        headers: {
            ...buildCorsHeaders(origin),
            'Access-Control-Max-Age': '86400',
        },
    });
}

async function handleProxyRequest(request, origin) {
    let body;
    try {
        body = await request.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON request body' }, 400, origin);
    }

    const targetUrl = body?.url;
    if (!targetUrl || typeof targetUrl !== 'string') {
        return jsonResponse({ error: 'Missing or invalid "url" field in request body' }, 400, origin);
    }

    if (!isAllowedTargetUrl(targetUrl)) {
        return jsonResponse({ error: 'Target host is not allowed' }, 403, origin);
    }

    try {
        const forwardHeaders = new Headers();
        const skipHeaders = new Set([
            'host',
            'connection',
            'keep-alive',
            'transfer-encoding',
            'upgrade',
            'origin',
            'referer',
            'content-length',
        ]);
        for (const [key, value] of request.headers.entries()) {
            if (!skipHeaders.has(key.toLowerCase())) {
                forwardHeaders.set(key, value);
            }
        }

        // Google News RSS blocks bot-like User-Agents; browsers cannot override User-Agent from JS.
        if (!forwardHeaders.has('User-Agent') && !forwardHeaders.has('user-agent')) {
            forwardHeaders.set(
                'User-Agent',
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            );
        }

        const response = await fetch(targetUrl, {
            method: body.method || 'GET',
            headers: forwardHeaders,
            body: body.body ? JSON.stringify(body.body) : undefined,
        });

        const responseBody = await response.text();
        return new Response(responseBody, {
            status: response.status,
            statusText: response.statusText,
            headers: {
                ...buildCorsHeaders(origin),
                'Content-Type': response.headers.get('Content-Type') || 'application/json',
            },
        });
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        return jsonResponse({ error: `Proxy request failed: ${msg}` }, 500, origin);
    }
}

export default {
    async fetch(request, env) {
        const origin = request.headers.get('Origin') || '';
        if (!isAllowedOrigin(origin, env)) {
            return jsonResponse({ error: 'Origin is not allowed' }, 403, '');
        }

        if (request.method === 'OPTIONS') {
            return handlePreflight(origin);
        }

        if (request.method === 'POST' && new URL(request.url).pathname === '/proxy') {
            return handleProxyRequest(request, origin);
        }

        return new Response('AssetTracker CORS Proxy - Use POST /proxy', {
            status: 200,
            headers: buildCorsHeaders(origin),
        });
    },
};
