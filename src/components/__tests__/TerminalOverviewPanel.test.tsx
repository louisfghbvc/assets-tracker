import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TerminalOverviewPanel } from '../TerminalOverviewPanel';
import type { StockNewsItem, StockOverviewData } from '../../services/terminalInsights';

const EQUITY_OVERVIEW: StockOverviewData = {
    symbol: 'NVDA',
    assetKind: 'equity',
    exchangeLabel: 'NASDAQ',
    currency: 'USD',
    sector: '科技',
    industry: '半導體',
    volume: 273_730_000,
    avgVolume30d: 328_060_000,
    marketCap: 3_060_000_000_000,
    dividendYieldPct: 0.8,
    peTtm: 13.49,
    basicEpsTtm: 9.34,
    netIncomeFy: 120_070_000_000,
    revenueFy: 215_940_000_000,
    sharesOutstanding: 23_190_000_000,
    beta1y: 2.19,
    fiftyTwoWeekHigh: 243.37,
    fiftyTwoWeekLow: 115.2,
    currentPrice: 127.53,
    grossProfitFy: 153_460_000_000,
    grossMarginPct: 71.07,
    operatingIncomeFy: 130_390_000_000,
    operatingMarginPct: 60.38,
    freeCashFlowFy: 96_680_000_000,
    annualCashDividendsPaid: 974_000_000,
    trailingDividendPerShare: 0.4,
    pbRatio: null,
    annualEarnings: [
        { asOfDate: '2025-01-31', label: '2025', revenue: 130_497_000_000, netIncome: 72_880_000_000, netMarginPct: 55.85, currency: 'USD' },
        { asOfDate: '2026-01-31', label: '2026', revenue: 215_938_000_000, netIncome: 120_067_000_000, netMarginPct: 55.6, currency: 'USD' },
    ],
    quarterlyEarnings: [
        { asOfDate: '2026-04-30', label: "'26 Q2", revenue: 81_615_000_000, netIncome: 58_321_000_000, netMarginPct: 71.46, currency: 'USD' },
        { asOfDate: '2026-07-31', label: "'26 Q3", revenue: 96_221_000_000, netIncome: 59_688_000_000, netMarginPct: 62.03, currency: 'USD' },
    ],
    fetchedAt: Date.now(),
};

const SAMPLE_FLASH_NEWS: StockNewsItem = {
    id: 'flash-1',
    title: '市場震盪、AI基礎設施需求續強',
    link: 'https://finance.yahoo.com/news/nvda-1.html',
    publisher: 'Reuters',
    publishedAt: Date.parse('2026-12-14T22:18:00+08:00'),
    source: 'yahoo-search',
};

describe('TerminalOverviewPanel', () => {
    it('renders flash news banner, 10 key statistics, expandable more financials, and annual/quarterly earnings', () => {
        const onOpenNewsTab = vi.fn();

        render(
            <TerminalOverviewPanel
                symbol="NVDA"
                overview={EQUITY_OVERVIEW}
                loading={false}
                error={null}
                latestNews={SAMPLE_FLASH_NEWS}
                newsLoading={false}
                livePrice={127.53}
                language="zh"
                onOpenNewsTab={onOpenNewsTab}
                onRetry={vi.fn()}
            />,
        );

        const flash = screen.getByTestId('terminal-flash-news');
        expect(flash).toHaveTextContent('市場震盪、AI基礎設施需求續強');
        fireEvent.click(flash);
        expect(onOpenNewsTab).toHaveBeenCalledTimes(1);

        expect(screen.getByTestId('stat-row-volume')).toHaveTextContent('273.73M');
        expect(screen.getByTestId('stat-row-avgVolume30d')).toHaveTextContent('328.06M');
        expect(screen.getByTestId('stat-row-marketCap')).toHaveTextContent('2.96T USD');
        expect(screen.getByTestId('stat-row-peTtm')).toHaveTextContent('13.65');
        expect(screen.getByTestId('stat-row-basicEpsTtm')).toHaveTextContent('9.34 USD');
        expect(screen.getByTestId('stat-row-netIncomeFy')).toHaveTextContent('120.07B USD');
        expect(screen.getByTestId('stat-row-revenueFy')).toHaveTextContent('215.94B USD');
        expect(screen.getByTestId('stat-row-sharesOutstanding')).toHaveTextContent('23.19B');
        expect(screen.getByTestId('stat-row-beta1y')).toHaveTextContent('2.19');

        expect(screen.queryByTestId('overview-more-financials-panel')).toBeNull();
        fireEvent.click(screen.getByTestId('overview-more-financials-btn'));
        const morePanel = screen.getByTestId('overview-more-financials-panel');
        expect(morePanel).toHaveTextContent('153.46B USD (71.1%)');
        expect(morePanel).toHaveTextContent('96.68B USD');

        expect(screen.getByTestId('earnings-chart')).toBeInTheDocument();
        expect(screen.getByTestId('earnings-selected-summary')).toHaveTextContent('2026-01-31');

        fireEvent.click(screen.getByTestId('earnings-mode-quarterly'));
        expect(screen.getByTestId('earnings-selected-summary')).toHaveTextContent('2026-07-31');

        fireEvent.click(screen.getByTestId('earnings-period-0'));
        expect(screen.getByTestId('earnings-selected-summary')).toHaveTextContent('2026-04-30');
        expect(screen.getByTestId('earnings-selected-summary')).toHaveTextContent('71.46%');
    });

    it('gracefully degrades non-equity symbols (Crypto) without NaN or corporate rows', () => {
        const cryptoOverview: StockOverviewData = {
            symbol: 'BTC-USD',
            assetKind: 'crypto',
            exchangeLabel: 'Crypto',
            currency: 'USD',
            volume: 510_000_000,
            avgVolume30d: 480_000_000,
            marketCap: null,
            dividendYieldPct: null,
            peTtm: null,
            basicEpsTtm: null,
            netIncomeFy: null,
            revenueFy: null,
            sharesOutstanding: null,
            beta1y: null,
            fiftyTwoWeekHigh: 108000,
            fiftyTwoWeekLow: 42000,
            currentPrice: 92000,
            grossProfitFy: null,
            grossMarginPct: null,
            operatingIncomeFy: null,
            operatingMarginPct: null,
            freeCashFlowFy: null,
            annualCashDividendsPaid: null,
            trailingDividendPerShare: null,
            pbRatio: null,
            annualEarnings: [],
            quarterlyEarnings: [],
            fetchedAt: Date.now(),
        };

        render(
            <TerminalOverviewPanel
                symbol="BTC-USD"
                overview={cryptoOverview}
                loading={false}
                error={null}
                latestNews={null}
                newsLoading={false}
                livePrice={92000}
                language="en"
                onOpenNewsTab={vi.fn()}
                onRetry={vi.fn()}
            />,
        );

        expect(screen.getByTestId('overview-non-equity-note')).toBeInTheDocument();
        expect(screen.queryByTestId('stat-row-peTtm')).toBeNull();
        expect(screen.queryByTestId('terminal-earnings-section')).toBeNull();
        expect(document.body.textContent).not.toContain('NaN');
    });

    it('renders retry state when overview fails to load', () => {
        const onRetry = vi.fn();
        render(
            <TerminalOverviewPanel
                symbol="NVDA"
                overview={null}
                loading={false}
                error="Network timeout"
                latestNews={null}
                newsLoading={false}
                livePrice={null}
                language="en"
                onOpenNewsTab={vi.fn()}
                onRetry={onRetry}
            />,
        );

        fireEvent.click(screen.getByTestId('overview-retry-btn'));
        expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('renders all TradingView-style Overview modules (1-12) and handles interactive toggles and peer clicks', () => {
        const onSelectSymbol = vi.fn();
        const fullOverview: StockOverviewData = {
            ...EQUITY_OVERVIEW,
            performance: [
                { key: '1W', returnPct: 2.34 },
                { key: '1M', returnPct: -1.5 },
                { key: '3M', returnPct: 8.2 },
                { key: '6M', returnPct: 15.1 },
                { key: 'YTD', returnPct: 22.4 },
                { key: '1Y', returnPct: 45.6 },
                { key: '3Y', returnPct: 120 },
                { key: '5Y', returnPct: 240 },
                { key: 'ALL', returnPct: 500 },
            ],
            technicals: {
                '1d': {
                    timeframe: '1d',
                    source: 'tradingview',
                    summary: { score: 0.55, label: 'strong_buy', buy: 18, neutral: 6, sell: 2, indicators: [] },
                    oscillators: {
                        score: 0.2,
                        label: 'buy',
                        buy: 4,
                        neutral: 5,
                        sell: 2,
                        indicators: [{ id: 'rsi14', name: 'RSI (14)', value: 58.2, action: 'neutral' }],
                    },
                    movingAverages: {
                        score: 0.85,
                        label: 'strong_buy',
                        buy: 14,
                        neutral: 1,
                        sell: 0,
                        indicators: [{ id: 'sma20', name: 'SMA (20)', value: 120.5, action: 'buy' }],
                    },
                },
                '1wk': {
                    timeframe: '1wk',
                    source: 'computed',
                    summary: { score: -0.35, label: 'sell', buy: 2, neutral: 4, sell: 8, indicators: [] },
                    oscillators: { score: -0.2, label: 'sell', buy: 1, neutral: 2, sell: 3, indicators: [] },
                    movingAverages: { score: -0.5, label: 'sell', buy: 1, neutral: 2, sell: 5, indicators: [] },
                },
            },
            analystRating: {
                consensusScore: 0.8,
                consensusLabel: 'strong_buy',
                targetMean: 180,
                targetMedian: 175,
                targetHigh: 220,
                targetLow: 135,
                strongBuy: 30,
                buy: 10,
                hold: 5,
                sell: 0,
                strongSell: 0,
                totalAnalysts: 45,
            },
            upcomingEarnings: {
                nextDateMs: Date.parse('2027-02-20T00:00:00Z'),
                epsEstimate: 1.45,
                revenueEstimate: 55_000_000_000,
                lastActualEps: 1.25,
                lastForecastEps: 1.15,
                lastReleaseDateMs: Date.parse('2026-11-20T00:00:00Z'),
            },
            epsHistory: [
                { asOfDate: '2026-07-31', label: "'26 Q3", actualEps: 1.1, estimateEps: 1.0, surprisePct: 10, currency: 'USD' },
                { asOfDate: '2026-10-31', label: "'26 Q4", actualEps: 1.25, estimateEps: 1.15, surprisePct: 8.7, currency: 'USD' },
            ],
            dividends: {
                dividendYieldPct: 1.2,
                trailing12mAmount: 1.5,
                payoutRatioPct: 25,
                frequency: 'quarterly',
                exDividendDate: '2026-12-01',
                annualPayouts: [
                    { year: '2025', totalAmount: 1.2, avgYieldPct: 1.1, payoutCount: 4 },
                    { year: '2026', totalAmount: 1.5, avgYieldPct: 1.2, payoutCount: 4 },
                ],
                recentPayouts: [{ date: '2026-12-01', timestampSec: 1796083200, amount: 0.4 }],
                currency: 'USD',
            },
            seasonals: {
                monthlyStats: Array.from({ length: 12 }, (_, idx) => ({
                    month: idx + 1,
                    avgReturnPct: idx % 2 === 0 ? 3.2 : -1.1,
                    winRatePct: idx % 2 === 0 ? 75 : 40,
                    sampleCount: 4,
                    positiveCount: idx % 2 === 0 ? 3 : 1,
                })),
                yearCurves: [
                    { year: 2025, isCurrentYear: false, points: [{ month: 1, cumulativePct: 2 }, { month: 12, cumulativePct: 18 }] },
                    { year: 2026, isCurrentYear: true, points: [{ month: 1, cumulativePct: 5 }, { month: 6, cumulativePct: 12 }] },
                ],
                sampleYears: 4,
            },
            companyProfile: {
                description: 'NVIDIA Corporation designs GPUs and AI infrastructure platforms worldwide.',
                sector: 'Technology',
                industry: 'Semiconductors',
                ceo: 'Jensen Huang',
                headquarters: 'Santa Clara, CA',
                foundedYear: '1993',
                website: 'https://www.nvidia.com',
            },
            employees: {
                count: 36000,
                revenuePerEmployee: 6_000_000,
                netIncomePerEmployee: 3_300_000,
            },
            relatedSymbols: [
                { symbol: 'AMD', name: 'AMD · 超微', market: 'US' },
                { symbol: 'AVGO', name: 'Broadcom · 博通', market: 'US' },
            ],
            extendedRatios: {
                forwardPe: 22.5,
                roePct: 68.4,
                roaPct: 45.2,
                totalCash: 38_000_000_000,
                totalDebt: 9_000_000_000,
                debtToEquity: 0.24,
                currentRatio: 3.1,
            },
            priceHistory1Y: [
                { date: '2026-01-01', close: 100 },
                { date: '2026-12-01', close: 127.53 },
            ],
        };

        render(
            <TerminalOverviewPanel
                symbol="NVDA"
                overview={fullOverview}
                loading={false}
                error={null}
                latestNews={SAMPLE_FLASH_NEWS}
                newsItems={[SAMPLE_FLASH_NEWS]}
                newsLoading={false}
                livePrice={127.53}
                colorScheme="tw"
                language="zh"
                onOpenNewsTab={vi.fn()}
                onSelectSymbol={onSelectSymbol}
                onRetry={vi.fn()}
            />,
        );

        expect(screen.getByTestId('overview-performance-card')).toBeInTheDocument();
        expect(screen.getByTestId('perf-tile-1W')).toHaveClass('tone-tw-up');
        expect(screen.getByTestId('perf-tile-1M')).toHaveClass('tone-tw-down');

        expect(screen.getByTestId('overview-technicals-card')).toBeInTheDocument();
        expect(screen.getByTestId('tech-rating-label')).toHaveTextContent('強力買入');
        fireEvent.click(screen.getByTestId('tech-tf-1wk'));
        expect(screen.getByTestId('tech-rating-label')).toHaveTextContent('賣出');
        fireEvent.click(screen.getByTestId('tech-tf-1d'));
        fireEvent.click(screen.getByTestId('tech-indicators-toggle'));
        expect(screen.getByTestId('tech-indicator-table')).toHaveTextContent('RSI (14)');

        expect(screen.getByTestId('overview-forecast-card')).toHaveTextContent('180.00 USD');
        expect(screen.getByTestId('upcoming-earnings-strip')).toHaveTextContent('2027-02-20');
        fireEvent.click(screen.getByTestId('earnings-mode-eps'));
        expect(screen.getByTestId('eps-chart')).toBeInTheDocument();

        expect(screen.getByTestId('overview-dividends-card')).toHaveTextContent('季配');
        expect(screen.getByTestId('overview-seasonals-card')).toBeInTheDocument();
        fireEvent.click(screen.getByTestId('seasonals-mode-overlay'));
        expect(screen.getByTestId('overview-seasonals-card')).toHaveTextContent('2026');

        expect(screen.getByTestId('overview-about-card')).toHaveTextContent('Jensen Huang');
        expect(screen.getByTestId('overview-employees-box')).toHaveTextContent('36,000');
        expect(screen.getByTestId('overview-news-preview-card')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('related-symbol-AMD'));
        expect(onSelectSymbol).toHaveBeenCalledWith('AMD');
    });

    it('renders ETF and Crypto specific metrics without corporate sections', () => {
        const etfOverview: StockOverviewData = {
            ...EQUITY_OVERVIEW,
            symbol: '0050.TW',
            assetKind: 'etf',
            currency: 'TWD',
            etfMetrics: { aum: 450_000_000_000, expenseRatioPct: 0.32, nav: 192.5 },
            annualEarnings: [],
            quarterlyEarnings: [],
        };
        const { rerender } = render(
            <TerminalOverviewPanel
                symbol="0050.TW"
                overview={etfOverview}
                loading={false}
                error={null}
                latestNews={null}
                newsLoading={false}
                livePrice={193}
                language="zh"
                onOpenNewsTab={vi.fn()}
                onRetry={vi.fn()}
            />,
        );
        expect(screen.getByTestId('stat-row-aum')).toHaveTextContent('450.00B TWD');
        expect(screen.getByTestId('stat-row-expenseRatio')).toHaveTextContent('0.32%');
        expect(screen.getByTestId('stat-row-nav')).toHaveTextContent('192.50 TWD');

        const cryptoOverview: StockOverviewData = {
            ...etfOverview,
            symbol: 'BTC-USD',
            assetKind: 'crypto',
            currency: 'USD',
            etfMetrics: null,
            cryptoMetrics: {
                marketCap: 1_900_000_000_000,
                volume24h: 45_000_000_000,
                circulatingSupply: 19_800_000,
                totalSupply: 19_800_000,
                maxSupply: 21_000_000,
                fdv: 2_016_000_000_000,
            },
        };
        rerender(
            <TerminalOverviewPanel
                symbol="BTC-USD"
                overview={cryptoOverview}
                loading={false}
                error={null}
                latestNews={null}
                newsLoading={false}
                livePrice={96000}
                language="zh"
                onOpenNewsTab={vi.fn()}
                onRetry={vi.fn()}
            />,
        );
        expect(screen.getByTestId('stat-row-circSupply')).toHaveTextContent('19.80M');
        expect(screen.getByTestId('stat-row-fdv')).toHaveTextContent('2.02T USD');
    });
});
