import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export const CHUNK_RELOAD_GUARD_KEY = 'asset_tracker_chunk_reload_v1';
export const CHUNK_RELOAD_COOLDOWN_MS = 30_000;
const DEFAULT_RETRY_DELAY_MS = 250;

const CHUNK_ERROR_PATTERNS = [
    'failed to fetch dynamically imported module',
    'importing a module script failed',
    'error loading dynamically imported module',
    'chunkloaderror',
    'loading chunk',
    'loading css chunk',
    'unable to preload css',
    'failed to load module script',
] as const;

let lastMemoryReloadAt = 0;

export interface ReloadGuardOptions {
    now?: () => number;
    reload?: () => void;
    storage?: Storage | null;
    cooldownMs?: number;
}

export interface LazyWithRetryOptions extends ReloadGuardOptions {
    retryDelayMs?: number;
}

function getDefaultStorage(): Storage | null {
    if (typeof window === 'undefined') return null;
    try {
        return window.sessionStorage;
    } catch {
        return null;
    }
}

function extractErrorText(error: unknown): string {
    if (typeof error === 'string') return error;
    if (error && typeof error === 'object') {
        const record = error as { name?: unknown; message?: unknown };
        const name = typeof record.name === 'string' ? record.name : '';
        const message = typeof record.message === 'string' ? record.message : '';
        return `${name} ${message}`.trim();
    }
    return '';
}

/**
 * Returns true when an error represents a failed dynamic module / chunk / CSS preload
 * (e.g. stale Workbox precache hashes after a PWA deploy or transient mobile network drops).
 */
export function isChunkLoadError(error: unknown): boolean {
    const text = extractErrorText(error).toLowerCase();
    if (!text) return false;
    return CHUNK_ERROR_PATTERNS.some((pattern) => text.includes(pattern));
}

function resolveStorage(explicitStorage?: Storage | null): Storage | null {
    return explicitStorage !== undefined ? explicitStorage : getDefaultStorage();
}

function readStoredReloadAt(storage: Storage | null): { available: boolean; at: number } {
    if (!storage) return { available: false, at: 0 };
    try {
        const raw = storage.getItem(CHUNK_RELOAD_GUARD_KEY);
        if (!raw) return { available: true, at: 0 };
        const parsed = JSON.parse(raw) as { at?: unknown } | null;
        const at = typeof parsed?.at === 'number' && Number.isFinite(parsed.at) ? parsed.at : 0;
        return { available: true, at };
    } catch {
        return { available: false, at: 0 };
    }
}

/**
 * Clears any persisted chunk-reload cooldown marker so future recovery attempts are allowed.
 */
export function clearChunkReloadGuard(storage?: Storage | null): void {
    lastMemoryReloadAt = 0;
    const target = resolveStorage(storage);
    if (!target) return;
    try {
        target.removeItem(CHUNK_RELOAD_GUARD_KEY);
    } catch {
        // Ignore storage errors (e.g. restricted private browsing quota)
    }
}

/**
 * Triggers a single guarded `window.location.reload()` when a chunk load fails.
 * Suppresses repeat reloads within `cooldownMs` so an offline device never enters a reload loop.
 */
export function reloadOnceForChunkError(
    chunkKey: string,
    options: ReloadGuardOptions = {},
): boolean {
    const nowFn = options.now ?? Date.now;
    const currentNow = nowFn();
    const cooldownMs = options.cooldownMs ?? CHUNK_RELOAD_COOLDOWN_MS;
    const targetStorage = resolveStorage(options.storage);

    const stored = readStoredReloadAt(targetStorage);
    const lastAt = stored.available ? stored.at : lastMemoryReloadAt;

    if (lastAt > 0 && currentNow - lastAt < cooldownMs) {
        return false;
    }

    let persisted = false;
    if (targetStorage) {
        try {
            targetStorage.setItem(
                CHUNK_RELOAD_GUARD_KEY,
                JSON.stringify({ at: currentNow, key: chunkKey }),
            );
            persisted = true;
        } catch {
            persisted = false;
        }
    }

    if (!persisted) {
        lastMemoryReloadAt = currentNow;
    }

    const doReload =
        options.reload
        ?? (() => {
            if (typeof window !== 'undefined') {
                window.location.reload();
            }
        });
    doReload();
    return true;
}

/**
 * Wraps `React.lazy` with one transient retry and a cooldown-guarded page reload on stale chunk errors.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
    importer: () => Promise<{ default: T }>,
    chunkKey: string,
    options: LazyWithRetryOptions = {},
): LazyExoticComponent<T> {
    const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;

    return lazy(async () => {
        try {
            return await importer();
        } catch (err) {
            if (!isChunkLoadError(err)) {
                throw err;
            }

            if (retryDelayMs > 0) {
                await new Promise<void>((resolve) => {
                    setTimeout(resolve, retryDelayMs);
                });
            }

            try {
                return await importer();
            } catch (retryErr) {
                if (isChunkLoadError(retryErr) && reloadOnceForChunkError(chunkKey, options)) {
                    // Keep Suspense spinner active while the browser reloads to the new deployment.
                    return new Promise<{ default: T }>(() => {});
                }
                throw retryErr;
            }
        }
    });
}
