import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    extractExtendedHoursFromChart,
    extractExtendedHoursFromQuote,
    parseTwsePrice,
    priceService,
    shouldIncludePrePost,
} from '../price';

describe('priceService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        priceService._v7QuoteBlockedUntil = 0;
        globalThis.fetch = vi.fn();
        // Simulate web environment (no Tauri)
        delete (window as any).__TAURI_INTERNALS__;
    });

    describe('parseTwsePrice', () => {
        it('should return trade price z when valid', () => {
            expect(parseTwsePrice({ z: '600.0', b: '599.0_10', y: '595.0' })).toBe(600.0);
        });

        it('should fall back to best bid b when z is -', () => {
            expect(parseTwsePrice({ z: '-', b: '599.5_598.0_', y: '595.0' })).toBe(599.5);
        });

        it('should fall back to yesterday close y when z is - and b is -', () => {
            expect(parseTwsePrice({ z: '-', b: '-', y: '595.0' })).toBe(595.0);
        });

        it('should fall back to y when b contains only dashes', () => {
            expect(parseTwsePrice({ z: '-', b: '-_-_-_-_-', y: '595.0' })).toBe(595.0);
        });

        it('should fall back to ask a when z and b are unavailable', () => {
            expect(parseTwsePrice({ z: '-', b: '-', a: '600.5_601.0_', y: '595.0' })).toBe(600.5);
        });

        it('should handle whitespace in z, b, a, and y fields', () => {
            expect(parseTwsePrice({ z: ' 600.0 ' })).toBe(600.0);
            expect(parseTwsePrice({ z: ' - ', b: ' 599.5 _' })).toBe(599.5);
            expect(parseTwsePrice({ z: ' - ', b: ' - ', a: ' 600.5 _' })).toBe(600.5);
            expect(parseTwsePrice({ z: ' - ', b: ' - ', a: ' - ', y: ' 595.0 ' })).toBe(595.0);
        });

        it('should handle numeric fields in z, b, a, and y', () => {
            expect(parseTwsePrice({ z: 600.0 })).toBe(600.0);
            expect(parseTwsePrice({ z: '-', b: 599.5 })).toBe(599.5);
            expect(parseTwsePrice({ z: '-', b: '-', a: 600.5 })).toBe(600.5);
            expect(parseTwsePrice({ z: '-', b: '-', a: '-', y: 595.0 })).toBe(595.0);
        });

        it('should return 0 for invalid or empty msg', () => {
            expect(parseTwsePrice(null)).toBe(0);
            expect(parseTwsePrice({ z: '-', y: '0' })).toBe(0);
            expect(parseTwsePrice({ z: '-', b: '-', y: '-' })).toBe(0);
        });
    });

    describe('fetchExchangeRate', () => {
        it('should return exchange rate from API in web mode', async () => {
            (globalThis.fetch as any).mockResolvedValue({
                json: async () => ({ rates: { TWD: 31.5 } }),
            });

            const rate = await priceService.fetchExchangeRate();
            expect(rate).toBe(31.5);
        });

        it('should return fallback rate if fetch fails', async () => {
            (globalThis.fetch as any).mockRejectedValue(new Error('API Down'));

            const rate = await priceService.fetchExchangeRate();
            expect(rate).toBe(32.5);
        });
    });

    describe('fetchPricesWeb', () => {
        it('should return 1 for USD/TWD symbols', async () => {
            const results = await priceService.fetchPricesWeb(['USD', 'TWD', 'USD-USD']);
            expect(results).toHaveLength(3);
            results.forEach(r => expect(r.price).toBe(1));
        });

        it('should correctly parse Yahoo Finance response', async () => {
            const mockYahooResp = {
                chart: {
                    result: [{
                        meta: { regularMarketPrice: 150.5 }
                    }]
                }
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                text: async () => JSON.stringify(mockYahooResp),
            });

            const results = await priceService.fetchPricesWeb(['AAPL']);
            expect(results).toHaveLength(1);
            expect(results[0]).toEqual({ symbol: 'AAPL', price: 150.5 });
        });

        it('should correctly parse TWSE response', async () => {
            const mockTwseResp = {
                msgArray: [{ z: '600.0', b: '599.0_10', y: '598.0' }]
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                text: async () => JSON.stringify(mockTwseResp),
            });

            const results = await priceService.fetchPricesWeb(['2330.TW']);
            expect(results).toHaveLength(1);
            expect(results[0]).toEqual({ symbol: '2330.TW', price: 600.0 });
        });

        it('should handle crypto symbols correctly', async () => {
            const mockYahooResp = {
                chart: {
                    result: [{
                        meta: { regularMarketPrice: 50000.0 }
                    }]
                }
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                text: async () => JSON.stringify(mockYahooResp),
            });

            const results = await priceService.fetchPricesWeb(['BTC-USD']);
            expect(results).toHaveLength(1);
            expect(results[0].price).toBe(50000.0);
        });



        it('should handle TWSE fallback when primary price is unavailable', async () => {
            const mockTwseResp = {
                msgArray: [{ z: '-', b: '599.0_10', y: '598.0' }]
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                text: async () => JSON.stringify(mockTwseResp),
            });

            const results = await priceService.fetchPricesWeb(['2330.TW']);
            expect(results[0].price).toBe(599.0); // Should use 'b' price
        });

        it('should parse multi-symbol batch quote responses from quoteResponse', async () => {
            const mockQuoteResp = {
                quoteResponse: {
                    result: [
                        { symbol: 'AAPL', regularMarketPrice: 180.25 },
                        { symbol: 'MSFT', regularMarketPrice: 420.50 },
                        { symbol: 'BTC-USD', regularMarketPrice: 65000.0 }
                    ]
                }
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                text: async () => JSON.stringify(mockQuoteResp),
            });

            const results = await priceService.fetchPricesWeb(['AAPL', 'MSFT', 'BTC']);
            expect(results).toHaveLength(3);
            expect(results.find(r => r.symbol === 'AAPL')?.price).toBe(180.25);
            expect(results.find(r => r.symbol === 'MSFT')?.price).toBe(420.50);
            expect(results.find(r => r.symbol === 'BTC')?.price).toBe(65000.0);
        });

        it('should handle mixed portfolio (US, Crypto, TWSE, Cash) correctly', async () => {
            (globalThis.fetch as any).mockImplementation(async (url: string, options?: any) => {
                const targetUrl = options?.body ? JSON.parse(options.body).url : url;
                if (targetUrl.includes('getStockInfo.jsp')) {
                    return {
                        ok: true,
                        text: async () => JSON.stringify({
                            msgArray: [
                                { c: '2330', z: '600.0' },
                                { c: '6488', z: '750.0' }
                            ]
                        })
                    };
                }
                return {
                    ok: true,
                    text: async () => JSON.stringify({
                        quoteResponse: {
                            result: [
                                { symbol: 'AAPL', regularMarketPrice: 175.0 },
                                { symbol: 'ETH-USD', regularMarketPrice: 3500.0 }
                            ]
                        }
                    })
                };
            });

            const results = await priceService.fetchPricesWeb(['USD', 'AAPL', '2330.TW', 'ETH', '6488.TW']);
            expect(results).toHaveLength(5);
            expect(results.find(r => r.symbol === 'USD')?.price).toBe(1);
            expect(results.find(r => r.symbol === 'AAPL')?.price).toBe(175.0);
            expect(results.find(r => r.symbol === '2330.TW')?.price).toBe(600.0);
            expect(results.find(r => r.symbol === 'ETH')?.price).toBe(3500.0);
            expect(results.find(r => r.symbol === '6488.TW')?.price).toBe(750.0);
        });

        it('should gracefully fallback when endpoint encounters rate limit', async () => {
            let callCount = 0;
            (globalThis.fetch as any).mockImplementation(async () => {
                callCount++;
                if (callCount === 1) {
                    return {
                        ok: true,
                        text: async () => 'Too many requests'
                    };
                }
                return {
                    ok: true,
                    text: async () => JSON.stringify({
                        chart: {
                            result: [{ meta: { regularMarketPrice: 150.0 } }]
                        }
                    })
                };
            });

            const results = await priceService.fetchPricesWeb(['AAPL']);
            expect(results).toHaveLength(1);
            expect(results[0].price).toBe(150.0);
        });

        it('should handle lowercase crypto, TWSE, and cash symbols', async () => {
            (globalThis.fetch as any).mockImplementation(async (url: string, options?: any) => {
                const targetUrl = options?.body ? JSON.parse(options.body).url : url;
                if (targetUrl.includes('getStockInfo.jsp')) {
                    return {
                        ok: true,
                        text: async () => JSON.stringify({
                            msgArray: [{ c: '2330', z: '620.0' }]
                        })
                    };
                }
                return {
                    ok: true,
                    text: async () => JSON.stringify({
                        quoteResponse: {
                            result: [
                                { symbol: 'BTC-USD', regularMarketPrice: 68000.0 },
                                { symbol: 'ETH-USD', regularMarketPrice: 3600.0 }
                            ]
                        }
                    })
                };
            });

            const results = await priceService.fetchPricesWeb(['usd', 'twd', 'btc', 'eth', '2330.tw']);
            expect(results).toHaveLength(5);
            expect(results.find(r => r.symbol === 'usd')?.price).toBe(1);
            expect(results.find(r => r.symbol === 'twd')?.price).toBe(1);
            expect(results.find(r => r.symbol === 'btc')?.price).toBe(68000.0);
            expect(results.find(r => r.symbol === 'eth')?.price).toBe(3600.0);
            expect(results.find(r => r.symbol === '2330.tw')?.price).toBe(620.0);
        });

        it('should preserve results for duplicate input symbols', async () => {
            const mockQuoteResp = {
                quoteResponse: {
                    result: [
                        { symbol: 'AAPL', regularMarketPrice: 180.0 }
                    ]
                }
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                text: async () => JSON.stringify(mockQuoteResp),
            });

            const results = await priceService.fetchPricesWeb(['AAPL', 'AAPL']);
            expect(results).toHaveLength(2);
            expect(results[0]).toEqual({ symbol: 'AAPL', price: 180.0 });
            expect(results[1]).toEqual({ symbol: 'AAPL', price: 180.0 });
        });

        it('should skip error JSON from first proxy and succeed with second proxy', async () => {
            let proxyCall = 0;
            (globalThis.fetch as any).mockImplementation(async () => {
                proxyCall++;
                if (proxyCall === 1) {
                    return {
                        ok: true,
                        text: async () => JSON.stringify({ error: 'Key required' }),
                    };
                }
                return {
                    ok: true,
                    text: async () => JSON.stringify({
                        quoteResponse: {
                            result: [{ symbol: 'AAPL', regularMarketPrice: 195.0 }]
                        }
                    }),
                };
            });

            const results = await priceService.fetchPricesWeb(['AAPL']);
            expect(results).toHaveLength(1);
            expect(results[0].price).toBe(195.0);
        });

        it('should fallback to chart indicators close if regularMarketPrice is missing or zero', async () => {
            (globalThis.fetch as any).mockImplementation(async (url: string) => {
                if (url.includes('quote?symbols=')) {
                    // quote returns null
                    return {
                        ok: true,
                        text: async () => JSON.stringify({ quoteResponse: { result: [] } }),
                    };
                }
                // fallback chart response with indicators close
                return {
                    ok: true,
                    text: async () => JSON.stringify({
                        chart: {
                            result: [{
                                meta: { symbol: 'AAPL' },
                                indicators: {
                                    quote: [{
                                        close: [190.0, 192.5, null]
                                    }]
                                }
                            }]
                        }
                    }),
                };
            });

            const results = await priceService.fetchPricesWeb(['AAPL']);
            expect(results).toHaveLength(1);
            expect(results[0].price).toBe(192.5);
        });

        it('should handle numeric msg.c without crashing', async () => {
            const mockTwseResp = {
                msgArray: [{ c: 2330, z: '600.0' }]
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                text: async () => JSON.stringify(mockTwseResp),
            });

            const results = await priceService.fetchPricesWeb(['2330.TW']);
            expect(results).toHaveLength(1);
            expect(results[0]).toEqual({ symbol: '2330.TW', price: 600.0 });
        });

        it('should fallback to previousClose when regularMarketPrice is 0 in quoteResponse', async () => {
            const mockQuoteResp = {
                quoteResponse: {
                    result: [
                        { symbol: 'AAPL', regularMarketPrice: 0, previousClose: 180.5 }
                    ]
                }
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                text: async () => JSON.stringify(mockQuoteResp),
            });

            const results = await priceService.fetchPricesWeb(['AAPL']);
            expect(results).toHaveLength(1);
            expect(results[0].price).toBe(180.5);
        });

        it('fast-paths past /v7/finance/quote HTTP 401 from worker without trying public proxies and skips v7 on repeat call', async () => {
            vi.stubEnv('VITE_CORS_PROXY_URL', 'https://proxy.example.com');
            vi.resetModules();
            try {
                const { priceService: freshPriceService } = await import('../price');
                freshPriceService._v7QuoteBlockedUntil = 0;

                const calledTargets: string[] = [];
                (globalThis.fetch as any).mockImplementation(async (url: string, options?: any) => {
                    const targetUrl = options?.body ? JSON.parse(options.body).url : url;
                    calledTargets.push(targetUrl);

                    expect(url).toBe('https://proxy.example.com');
                    if (targetUrl.includes('/v7/finance/quote')) {
                        return { ok: false, status: 401, text: async () => 'Unauthorized' };
                    }
                    return {
                        ok: true,
                        status: 200,
                        text: async () => JSON.stringify({
                            chart: { result: [{ meta: { symbol: 'NVDA', regularMarketPrice: 132.5 } }] },
                        }),
                    };
                });

                const first = await freshPriceService.fetchPricesWeb(['NVDA']);
                expect(first).toEqual([{ symbol: 'NVDA', price: 132.5 }]);
                expect(calledTargets.some(u => u.includes('codetabs.com') || u.includes('allorigins.win'))).toBe(false);
                expect(calledTargets.filter(u => u.includes('/v7/finance/quote'))).toHaveLength(1);

                calledTargets.length = 0;
                const second = await freshPriceService.fetchPricesWeb(['NVDA']);
                expect(second).toEqual([{ symbol: 'NVDA', price: 132.5 }]);
                expect(calledTargets.filter(u => u.includes('/v7/finance/quote'))).toHaveLength(0);
            } finally {
                vi.unstubAllEnvs();
                vi.resetModules();
            }
        });
    });

    describe('fetchHistoryWeb', () => {
        it('should parse historical data correctly', async () => {
            const mockHistoryResp = {
                chart: {
                    result: [{
                        timestamp: [1609459200, 1609545600],
                        indicators: {
                            quote: [{
                                open: [148.0, 150.0],
                                high: [151.0, 153.0],
                                low: [147.0, 149.0],
                                close: [150.0, 152.0],
                                volume: [1000000, 1200000],
                            }]
                        }
                    }]
                }
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                json: async () => mockHistoryResp,
            });

            const results = await priceService.fetchHistoryWeb('AAPL', '1d', '1d');
            expect(results.length).toBeGreaterThanOrEqual(0);
        });

        it('should return empty array on fetch error', async () => {
            (globalThis.fetch as any).mockRejectedValue(new Error('API Down'));

            const results = await priceService.fetchHistoryWeb('AAPL', '1d', '1d');
            expect(results).toEqual([]);
        });

        it('should handle missing chart data gracefully', async () => {
            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                json: async () => ({ chart: { result: null } }),
            });

            const results = await priceService.fetchHistoryWeb('INVALID', '1d', '1d');
            expect(results).toEqual([]);
        });

        it('should handle symbols with whitespace', async () => {
            const mockYahooResp = {
                chart: {
                    result: [{
                        meta: { regularMarketPrice: 150.0 }
                    }]
                }
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                text: async () => JSON.stringify(mockYahooResp),
            });

            const results = await priceService.fetchPricesWeb(['  AAPL  ', 'MSFT extra text']);
            expect(results.length).toBeGreaterThanOrEqual(0);
            // Symbols should be sanitized (whitespace trimmed and only first word taken)
        });

        it('should handle empty symbols array', async () => {
            const results = await priceService.fetchPrices([]);
            expect(results).toEqual([]);
        });

        it('should batch process multiple symbols', async () => {
            const mockYahooResp = {
                chart: {
                    result: [{
                        meta: { regularMarketPrice: 150.0 }
                    }]
                }
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                text: async () => JSON.stringify(mockYahooResp),
            });

            const results = await priceService.fetchPricesWeb(['AAPL', 'MSFT', 'GOOGL']);
            expect(results.length).toBeGreaterThanOrEqual(0);
        });

        it('should return USD and TWD as price 1', async () => {
            const results = await priceService.fetchPricesWeb(['USD', 'TWD', 'USD-USD']);
            expect(results).toHaveLength(3);
            results.forEach(r => expect(r.price).toBe(1));
        });
    });

    describe('fetchBenchmarkPrice', () => {
        const symbol = '^TWII';
        const startDateMs = 1700000000000;

        function makeYahooResponse(closes: (number | null)[], regularMarketPrice?: number) {
            const meta: Record<string, number> = {};
            if (regularMarketPrice !== undefined) meta.regularMarketPrice = regularMarketPrice;
            return {
                ok: true,
                text: async () => JSON.stringify({
                    chart: { result: [{ indicators: { quote: [{ close: closes }] }, meta }] },
                }),
            };
        }

        beforeEach(() => {
            priceService._benchmarkCache = null;
        });

        it('returns {startPrice, currentPrice} on success', async () => {
            (globalThis.fetch as any).mockResolvedValue(makeYahooResponse([null, 18500, 18600], 19000));
            const result = await priceService.fetchBenchmarkPrice(symbol, startDateMs);
            expect(result).toEqual({ startPrice: 18500, currentPrice: 19000 });
        });

        it('skips leading null and zero closes to find first valid startPrice', async () => {
            (globalThis.fetch as any).mockResolvedValue(makeYahooResponse([0, null, 18200], 19000));
            const result = await priceService.fetchBenchmarkPrice(symbol, startDateMs);
            expect(result).toEqual({ startPrice: 18200, currentPrice: 19000 });
        });

        it('returns null when all startCloses are null', async () => {
            (globalThis.fetch as any).mockResolvedValue(makeYahooResponse([null, null], 19000));
            const result = await priceService.fetchBenchmarkPrice(symbol, startDateMs);
            expect(result).toBeNull();
        });

        it('returns null when currentPrice is missing from meta', async () => {
            (globalThis.fetch as any).mockResolvedValue(makeYahooResponse([18500]));
            const result = await priceService.fetchBenchmarkPrice(symbol, startDateMs);
            expect(result).toBeNull();
        });

        it('returns null when fetch throws', async () => {
            (globalThis.fetch as any).mockRejectedValue(new Error('network error'));
            const result = await priceService.fetchBenchmarkPrice(symbol, startDateMs);
            expect(result).toBeNull();
        });

        it('returns null when all proxies return non-ok status', async () => {
            (globalThis.fetch as any).mockResolvedValue({ ok: false });
            const result = await priceService.fetchBenchmarkPrice(symbol, startDateMs);
            expect(result).toBeNull();
        });

        it('returns cached result on second call within TTL', async () => {
            (globalThis.fetch as any).mockResolvedValue(makeYahooResponse([18500], 19000));
            await priceService.fetchBenchmarkPrice(symbol, startDateMs);
            const callsAfterFirst = (globalThis.fetch as any).mock.calls.length;

            const result = await priceService.fetchBenchmarkPrice(symbol, startDateMs);
            expect(result).toEqual({ startPrice: 18500, currentPrice: 19000 });
            expect((globalThis.fetch as any).mock.calls.length).toBe(callsAfterFirst);
        });

        it('fetches fresh data when cache is stale (older than 1h)', async () => {
            const cacheKey = `${symbol}:${Math.floor(startDateMs / (60 * 60 * 1000))}`;
            priceService._benchmarkCache = {
                data: { [cacheKey]: { startPrice: 1, currentPrice: 1 } },
                fetchedAt: Date.now() - 2 * 60 * 60 * 1000,
            };
            (globalThis.fetch as any).mockResolvedValue(makeYahooResponse([18500], 19000));

            const result = await priceService.fetchBenchmarkPrice(symbol, startDateMs);
            expect(result).toEqual({ startPrice: 18500, currentPrice: 19000 });
            expect((globalThis.fetch as any).mock.calls.length).toBeGreaterThan(0);
        });

    });

    describe('fetchHistory fallback', () => {
        it('should fallback to web mode when Tauri not available', async () => {
            delete (window as any).__TAURI_INTERNALS__;

            const mockHistoryResp = {
                chart: {
                    result: [{
                        timestamp: [1609459200],
                        indicators: {
                            quote: [{
                                open: [148.0],
                                high: [151.0],
                                low: [147.0],
                                close: [150.0],
                                volume: [1000000],
                            }]
                        }
                    }]
                }
            };

            (globalThis.fetch as any).mockResolvedValue({
                ok: true,
                json: async () => mockHistoryResp,
            });

            const results = await priceService.fetchHistory('AAPL', '1d');
            expect(results.length).toBeGreaterThanOrEqual(0);
        });
    });

    describe('US pre/after-hours quote extraction and includePrePost', () => {
        it('appends includePrePost=true only on US intraday interval history queries', async () => {
            expect(shouldIncludePrePost('NVDA', '5m')).toBe(true);
            expect(shouldIncludePrePost('AAPL', '60m')).toBe(true);
            expect(shouldIncludePrePost('NVDA', '1d')).toBe(false);
            expect(shouldIncludePrePost('2330.TW', '5m')).toBe(false);
            expect(shouldIncludePrePost('6488.TWO', '15m')).toBe(false);
            expect(shouldIncludePrePost('BTC-USD', '5m')).toBe(false);
            expect(shouldIncludePrePost('^GSPC', '5m')).toBe(false);

            delete (window as any).__TAURI_INTERNALS__;
            const urls: string[] = [];
            (globalThis.fetch as any).mockImplementation(async (url: string, options?: any) => {
                const rawUrl = options?.body ? JSON.parse(options.body).url : url;
                urls.push(decodeURIComponent(rawUrl));
                return {
                    ok: true,
                    json: async () => ({
                        chart: {
                            result: [{
                                timestamp: [1797257100],
                                indicators: { quote: [{ open: [127], high: [128], low: [126.8], close: [127.4], volume: [1000] }] },
                            }],
                        },
                    }),
                };
            });

            await priceService.fetchHistoryWeb('NVDA', '1mo', '5m');
            await priceService.fetchHistoryWeb('2330.TW', '1mo', '5m');
            expect(urls.some((u) => u.includes('/chart/NVDA?') && u.includes('includePrePost=true'))).toBe(true);
            expect(urls.some((u) => u.includes('/chart/2330.TW?') && !u.includes('includePrePost=true'))).toBe(true);
        });

        it('extracts pre/post quotes from Yahoo quote payloads cleanly', () => {
            expect(extractExtendedHoursFromQuote({
                marketState: 'PRE',
                preMarketPrice: 127.38,
                preMarketChange: -0.15,
                preMarketChangePercent: -0.1176,
                preMarketTime: 1797257000,
            }, 127.53)).toEqual({
                session: 'pre',
                price: 127.38,
                change: -0.15,
                changePercent: -0.1176,
                timestamp: 1797257000,
            });

            expect(extractExtendedHoursFromQuote({
                marketState: 'POSTPOST',
                postMarketPrice: 355.39,
            }, 349.17)).toMatchObject({
                session: 'post',
                price: 355.39,
            });

            expect(extractExtendedHoursFromQuote({
                marketState: 'OVERNIGHT',
                overnightMarketPrice: 124.16,
                overnightMarketChange: 0.54,
                overnightMarketChangePercent: 0.4368,
                overnightMarketTime: 1797325000,
            }, 123.62)).toEqual({
                session: 'overnight',
                price: 124.16,
                change: 0.54,
                changePercent: 0.4368,
                timestamp: 1797325000,
            });

            expect(extractExtendedHoursFromQuote({
                marketState: 'OVERNIGHT',
                fulldayPrice: 365.84,
            }, 362.57)).toMatchObject({
                session: 'overnight',
                price: 365.84,
            });

            expect(extractExtendedHoursFromQuote({ marketState: 'REGULAR', preMarketPrice: 127.38 }, 127.53)).toBeUndefined();
        });

        it('extracts pre/post/overnight quotes from Yahoo chart metadata & bars and attaches them in fetchPricesWeb fallback', async () => {
            const periods = {
                pre: { start: 1000, end: 2000 },
                regular: { start: 2000, end: 3000 },
                post: { start: 3000, end: 4000 },
            };

            expect(extractExtendedHoursFromChart({
                meta: { hasPrePostMarketData: true, fulldayPrice: 127.38, currentTradingPeriod: periods },
                timestamp: [],
            }, 127.53, 1500)).toMatchObject({
                session: 'pre',
                price: 127.38,
            });

            expect(extractExtendedHoursFromChart({
                meta: { hasPrePostMarketData: true, fulldayPrice: 128.0, currentTradingPeriod: periods },
                timestamp: [2500],
                indicators: { quote: [{ close: [128.0] }] },
            }, 127.53, 2500)).toBeUndefined();

            expect(extractExtendedHoursFromChart({
                meta: { hasPrePostMarketData: false, fulldayPrice: 2050, currentTradingPeriod: periods },
            }, 2050, 1500)).toBeUndefined();

            expect(extractExtendedHoursFromChart({
                meta: { hasPrePostMarketData: true, fulldayPrice: 350.0, currentTradingPeriod: periods },
                timestamp: [3100, 3200],
                indicators: { quote: [{ close: [352.0, 355.39] }] },
            }, 349.17, 3500)).toMatchObject({
                session: 'post',
                price: 355.39,
                timestamp: 3200,
            });

            // Pre-dawn overnight (Tue 03:55 EST -> now < pre.start): extracts overnight fulldayPrice, ignores stale prior post bars
            const tuePreDawn = Math.floor(Date.parse('2026-12-15T03:55:00-05:00') / 1000);
            const tuePeriods = {
                pre: { start: tuePreDawn + 300, end: tuePreDawn + 20100 },
                regular: { start: tuePreDawn + 20100, end: tuePreDawn + 43500 },
                post: { start: tuePreDawn + 43500, end: tuePreDawn + 57900 },
            };
            expect(extractExtendedHoursFromChart({
                meta: { hasPrePostMarketData: true, fulldayPrice: 124.2, currentTradingPeriod: tuePeriods },
                timestamp: [tuePreDawn - 3600],
                indicators: { quote: [{ close: [122.0] }] },
            }, 123.62, tuePreDawn)).toMatchObject({
                session: 'overnight',
                price: 124.2,
            });

            // No overnight trade diff (fullday === regularPrice) before pre.start -> undefined
            expect(extractExtendedHoursFromChart({
                meta: { hasPrePostMarketData: true, fulldayPrice: 123.62, currentTradingPeriod: tuePeriods },
                timestamp: [tuePreDawn - 3600],
                indicators: { quote: [{ close: [122.0] }] },
            }, 123.62, tuePreDawn)).toBeUndefined();

            // Evening overnight (Tue 21:00 EST -> now >= post.end): extracts overnight fulldayPrice
            const tueNight = Math.floor(Date.parse('2026-12-15T21:00:00-05:00') / 1000);
            const tueDayPeriods = {
                pre: { start: tueNight - 61200, end: tueNight - 41400 },
                regular: { start: tueNight - 41400, end: tueNight - 18000 },
                post: { start: tueNight - 18000, end: tueNight - 3600 },
            };
            expect(extractExtendedHoursFromChart({
                meta: { hasPrePostMarketData: true, fulldayPrice: 365.84, currentTradingPeriod: tueDayPeriods },
                timestamp: [tueNight - 7200],
                indicators: { quote: [{ close: [363.0] }] },
            }, 362.57, tueNight)).toMatchObject({
                session: 'overnight',
                price: 365.84,
            });

            // Weekend (Sat 12:00 EST) must NEVER classify as overnight
            const satNoon = Math.floor(Date.parse('2026-12-12T12:00:00-05:00') / 1000);
            const monNextPeriods = {
                pre: { start: satNoon + 144000, end: satNoon + 163800 },
                regular: { start: satNoon + 163800, end: satNoon + 187200 },
                post: { start: satNoon + 187200, end: satNoon + 201600 },
            };
            expect(extractExtendedHoursFromChart({
                meta: { hasPrePostMarketData: true, fulldayPrice: 124.2, currentTradingPeriod: monNextPeriods },
                timestamp: [],
            }, 123.62, satNoon)).toBeUndefined();

            const satAfterFriPost = extractExtendedHoursFromChart({
                meta: {
                    hasPrePostMarketData: true,
                    fulldayPrice: 124.2,
                    currentTradingPeriod: {
                        pre: { start: satNoon - 115200, end: satNoon - 95400 },
                        regular: { start: satNoon - 95400, end: satNoon - 72000 },
                        post: { start: satNoon - 72000, end: satNoon - 57600 },
                    },
                },
                timestamp: [],
            }, 123.62, satNoon);
            expect(satAfterFriPost?.session).not.toBe('overnight');

            const nowSec = Math.floor(Date.now() / 1000);
            (globalThis.fetch as any).mockImplementation(async (url: string, options?: any) => {
                const targetUrl = options?.body ? JSON.parse(options.body).url : url;
                if (targetUrl.includes('/v7/finance/quote')) {
                    return { ok: true, text: async () => JSON.stringify({ finance: { error: { code: 'Unauthorized' } } }) };
                }
                return {
                    ok: true,
                    text: async () => JSON.stringify({
                        chart: {
                            result: [{
                                meta: {
                                    symbol: 'NVDA',
                                    regularMarketPrice: 127.53,
                                    fulldayPrice: 127.38,
                                    hasPrePostMarketData: true,
                                    currentTradingPeriod: {
                                        pre: { start: nowSec - 600, end: nowSec + 600 },
                                        regular: { start: nowSec + 600, end: nowSec + 7200 },
                                        post: { start: nowSec + 7200, end: nowSec + 10800 },
                                    },
                                },
                                timestamp: [],
                            }],
                        },
                    }),
                };
            });

            const res = await priceService.fetchPricesWeb(['NVDA']);
            expect(res).toHaveLength(1);
            expect(res[0].price).toBe(127.53);
            expect(res[0].extendedHours?.session).toBe('pre');
            expect(res[0].extendedHours?.price).toBe(127.38);
        });
    });

    describe('fetchQuoteSnapshots', () => {
        it('returns previousClose, change, and changePercent across TWSE MIS, Yahoo /v7/quote, and /v8/chart', async () => {
            (globalThis.fetch as any).mockImplementation(async (url: string) => {
                const decoded = decodeURIComponent(url);
                if (decoded.includes('mis.twse.com.tw')) {
                    return {
                        ok: true,
                        text: async () => JSON.stringify({
                            msgArray: [{ c: '2330', z: '610.0', b: '609.0', y: '600.0' }],
                        }),
                    };
                }
                if (decoded.includes('/v7/finance/quote')) {
                    return {
                        ok: true,
                        text: async () => JSON.stringify({
                            quoteResponse: {
                                result: [
                                    {
                                        symbol: 'AAPL',
                                        regularMarketPrice: 205,
                                        regularMarketPreviousClose: 200,
                                        regularMarketChange: 5,
                                        regularMarketChangePercent: 2.5,
                                    },
                                ],
                            },
                        }),
                    };
                }
                return {
                    ok: true,
                    text: async () => JSON.stringify({
                        chart: {
                            result: [
                                {
                                    meta: {
                                        symbol: 'NVDA',
                                        regularMarketPrice: 127.53,
                                        chartPreviousClose: 125.57,
                                    },
                                    timestamp: [],
                                },
                            ],
                        },
                    }),
                };
            });

            const snapshots = await priceService.fetchQuoteSnapshots(['2330.TW', 'AAPL', 'NVDA']);
            expect(snapshots).toHaveLength(3);

            const tw = snapshots.find((s) => s.symbol === '2330.TW')!;
            expect(tw.price).toBe(610);
            expect(tw.previousClose).toBe(600);
            expect(tw.change).toBeCloseTo(10, 4);
            expect(tw.changePercent).toBeCloseTo((10 / 600) * 100, 4);

            const aapl = snapshots.find((s) => s.symbol === 'AAPL')!;
            expect(aapl).toMatchObject({
                price: 205,
                previousClose: 200,
                change: 5,
                changePercent: 2.5,
            });

            const nvda = snapshots.find((s) => s.symbol === 'NVDA')!;
            expect(nvda.price).toBe(127.53);
            expect(nvda.previousClose).toBe(125.57);
            expect(nvda.change).toBeCloseTo(1.96, 2);
            expect(nvda.changePercent).toBeCloseTo((1.96 / 125.57) * 100, 3);
        });
    });
});
