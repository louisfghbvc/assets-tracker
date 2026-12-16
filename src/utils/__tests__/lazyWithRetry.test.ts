import { Component, createElement, Suspense, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import {
    CHUNK_RELOAD_COOLDOWN_MS,
    CHUNK_RELOAD_GUARD_KEY,
    clearChunkReloadGuard,
    isChunkLoadError,
    lazyWithRetry,
    reloadOnceForChunkError,
} from '../lazyWithRetry';

class TestCatcher extends Component<{ children: ReactNode }, { caught: unknown }> {
    state: { caught: unknown } = { caught: null };

    static getDerivedStateFromError(error: unknown) {
        return { caught: error };
    }

    render() {
        if (this.state.caught) {
            const msg = this.state.caught instanceof Error
                ? this.state.caught.message
                : String(this.state.caught);
            return createElement('div', { 'data-testid': 'caught-error' }, msg);
        }
        return this.props.children;
    }
}

function createMemoryStorage(): Storage {
    const map = new Map<string, string>();
    return {
        get length() {
            return map.size;
        },
        clear: () => map.clear(),
        getItem: (key: string) => map.get(key) ?? null,
        key: (index: number) => Array.from(map.keys())[index] ?? null,
        removeItem: (key: string) => {
            map.delete(key);
        },
        setItem: (key: string, value: string) => {
            map.set(key, String(value));
        },
    };
}

describe('lazyWithRetry utilities', () => {
    beforeEach(() => {
        clearChunkReloadGuard();
        sessionStorage.clear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        clearChunkReloadGuard();
        sessionStorage.clear();
    });

    describe('isChunkLoadError', () => {
        it('matches Chrome, Safari iOS, Firefox, Webpack, and Vite preload chunk errors', () => {
            const chunkMessages = [
                new TypeError('Failed to fetch dynamically imported module: https://example.com/assets/WatchlistView-123.js'),
                new TypeError('Importing a module script failed.'),
                new TypeError('error loading dynamically imported module: https://example.com/chunk.js'),
                Object.assign(new Error('Loading chunk 42 failed.'), { name: 'ChunkLoadError' }),
                new Error('Loading CSS chunk styles-abc failed.'),
                new Error('Unable to preload CSS for /assets/TerminalView-abc.css'),
                new Error('Failed to load module script: Expected a JavaScript-or-Wasm module script'),
            ];

            for (const err of chunkMessages) {
                expect(isChunkLoadError(err)).toBe(true);
            }
        });

        it('returns false for ordinary runtime errors and empty values', () => {
            expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'foo')"))).toBe(false);
            expect(isChunkLoadError(new Error('Network timeout while fetching quotes'))).toBe(false);
            expect(isChunkLoadError(null)).toBe(false);
            expect(isChunkLoadError(undefined)).toBe(false);
            expect(isChunkLoadError({})).toBe(false);
        });
    });

    describe('reloadOnceForChunkError', () => {
        it('triggers reload once, suppresses duplicates inside cooldown, and resets after cooldown or clear', () => {
            const storage = createMemoryStorage();
            const reload = vi.fn();
            let nowMs = 1_000_000;

            expect(reloadOnceForChunkError('TerminalView', { storage, reload, now: () => nowMs })).toBe(true);
            expect(reload).toHaveBeenCalledTimes(1);
            expect(storage.getItem(CHUNK_RELOAD_GUARD_KEY)).toContain('TerminalView');

            // Suppressed within 30s cooldown
            nowMs += 5_000;
            expect(reloadOnceForChunkError('TerminalView', { storage, reload, now: () => nowMs })).toBe(false);
            expect(reload).toHaveBeenCalledTimes(1);

            // Allowed again after cooldown expires
            nowMs += CHUNK_RELOAD_COOLDOWN_MS;
            expect(reloadOnceForChunkError('TerminalView', { storage, reload, now: () => nowMs })).toBe(true);
            expect(reload).toHaveBeenCalledTimes(2);

            // Clear resets cooldown immediately
            clearChunkReloadGuard(storage);
            expect(storage.getItem(CHUNK_RELOAD_GUARD_KEY)).toBeNull();
            expect(reloadOnceForChunkError('TerminalView', { storage, reload, now: () => nowMs })).toBe(true);
            expect(reload).toHaveBeenCalledTimes(3);
        });

        it('falls back gracefully when sessionStorage throws', () => {
            const brokenStorage = {
                length: 0,
                clear: () => { throw new Error('SecurityError'); },
                getItem: () => { throw new Error('SecurityError'); },
                key: () => null,
                removeItem: () => { throw new Error('SecurityError'); },
                setItem: () => { throw new Error('QuotaExceededError'); },
            } satisfies Storage;

            const reload = vi.fn();
            let nowMs = 500_000;

            expect(reloadOnceForChunkError('Chart', { storage: brokenStorage, reload, now: () => nowMs })).toBe(true);
            expect(reload).toHaveBeenCalledTimes(1);

            nowMs += 1_000;
            expect(reloadOnceForChunkError('Chart', { storage: brokenStorage, reload, now: () => nowMs })).toBe(false);
            expect(reload).toHaveBeenCalledTimes(1);
        });
    });

    describe('lazyWithRetry component loader', () => {
        it('renders resolved lazy component on first attempt', async () => {
            const Sample = () => createElement('div', { 'data-testid': 'loaded-view' }, 'OK');
            const LazySample = lazyWithRetry(async () => ({ default: Sample }), 'SampleOk', {
                retryDelayMs: 0,
            });

            render(
                createElement(
                    Suspense,
                    { fallback: createElement('div', { 'data-testid': 'suspense-loading' }, 'Loading') },
                    createElement(LazySample),
                ),
            );

            await waitFor(() => expect(screen.getByTestId('loaded-view')).toHaveTextContent('OK'));
        });

        it('retries once on transient chunk error and recovers without reloading', async () => {
            const Sample = () => createElement('div', { 'data-testid': 'recovered-view' }, 'Recovered');
            const reload = vi.fn();
            const importer = vi
                .fn<() => Promise<{ default: typeof Sample }>>()
                .mockRejectedValueOnce(new TypeError('Failed to fetch dynamically imported module'))
                .mockResolvedValueOnce({ default: Sample });

            const LazySample = lazyWithRetry(importer, 'SampleTransient', {
                retryDelayMs: 0,
                reload,
                storage: createMemoryStorage(),
            });

            render(
                createElement(
                    Suspense,
                    { fallback: createElement('div', { 'data-testid': 'suspense-loading' }, 'Loading') },
                    createElement(LazySample),
                ),
            );

            await waitFor(() => expect(screen.getByTestId('recovered-view')).toBeInTheDocument());
            expect(importer).toHaveBeenCalledTimes(2);
            expect(reload).not.toHaveBeenCalled();
        });

        it('triggers a single guarded reload on persistent chunk failure', async () => {
            const storage = createMemoryStorage();
            const reload = vi.fn();
            const Sample = () => createElement('div');
            const importer = vi
                .fn<() => Promise<{ default: typeof Sample }>>()
                .mockRejectedValue(new TypeError('Importing a module script failed.'));

            const LazySample = lazyWithRetry(importer, 'TerminalView', {
                retryDelayMs: 0,
                reload,
                storage,
                now: () => 2_000_000,
            });

            render(
                createElement(
                    TestCatcher,
                    null,
                    createElement(
                        Suspense,
                        { fallback: createElement('div', { 'data-testid': 'suspense-loading' }, 'Loading') },
                        createElement(LazySample),
                    ),
                ),
            );

            await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
            expect(importer).toHaveBeenCalledTimes(2);
            expect(screen.getByTestId('suspense-loading')).toBeInTheDocument();
            expect(screen.queryByTestId('caught-error')).not.toBeInTheDocument();
        });

        it('rethrows into ErrorBoundary when reload cooldown suppresses a second reload', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            const storage = createMemoryStorage();
            storage.setItem(CHUNK_RELOAD_GUARD_KEY, JSON.stringify({ at: 2_000_000, key: 'TerminalView' }));
            const reload = vi.fn();
            const Sample = () => createElement('div');
            const importer = vi
                .fn<() => Promise<{ default: typeof Sample }>>()
                .mockRejectedValue(new TypeError('Failed to fetch dynamically imported module: TerminalView.js'));

            const LazySample = lazyWithRetry(importer, 'TerminalView', {
                retryDelayMs: 0,
                reload,
                storage,
                now: () => 2_005_000,
            });

            render(
                createElement(
                    TestCatcher,
                    null,
                    createElement(
                        Suspense,
                        { fallback: createElement('div', { 'data-testid': 'suspense-loading' }, 'Loading') },
                        createElement(LazySample),
                    ),
                ),
            );

            await waitFor(() => expect(screen.getByTestId('caught-error')).toBeInTheDocument());
            expect(reload).not.toHaveBeenCalled();
        });

        it('rethrows non-chunk errors immediately without retrying or reloading', async () => {
            vi.spyOn(console, 'error').mockImplementation(() => {});
            const reload = vi.fn();
            const Sample = () => createElement('div');
            const importer = vi
                .fn<() => Promise<{ default: typeof Sample }>>()
                .mockRejectedValue(new Error('Module evaluation syntax bug'));

            const LazySample = lazyWithRetry(importer, 'BrokenMod', {
                retryDelayMs: 0,
                reload,
                storage: createMemoryStorage(),
            });

            render(
                createElement(
                    TestCatcher,
                    null,
                    createElement(
                        Suspense,
                        { fallback: createElement('div', { 'data-testid': 'suspense-loading' }, 'Loading') },
                        createElement(LazySample),
                    ),
                ),
            );

            await waitFor(() =>
                expect(screen.getByTestId('caught-error')).toHaveTextContent('Module evaluation syntax bug'),
            );
            expect(importer).toHaveBeenCalledTimes(1);
            expect(reload).not.toHaveBeenCalled();
        });
    });
});
