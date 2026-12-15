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
});
