import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TerminalNewsPanel } from '../TerminalNewsPanel';
import type { StockNewsItem } from '../../services/terminalInsights';

const SAMPLE_ITEMS: StockNewsItem[] = [
    {
        id: 'n1',
        title: '台積電2029先進封裝路線圖拆解',
        link: 'https://tw.stock.yahoo.com/news/tsmc-cowos.html',
        publisher: 'Yahoo財經',
        publishedAt: Date.now() - 15 * 60_000,
        summary: 'SRAM儲存頻寬大幅提升。',
        relatedTickers: ['2330.TW', 'TSM'],
        isFlash: true,
        source: 'yahoo-rss',
    },
    {
        id: 'n2',
        title: 'Reuters AI Chip Update',
        link: 'https://tw.tradingview.com/news/reuters:2/',
        publisher: 'Reuters',
        publishedAt: Date.now() - 30 * 60_000,
        isPaywall: true,
        source: 'tradingview',
    },
];

describe('TerminalNewsPanel', () => {
    it('renders clickable news cards that invoke onSelectNews instead of leaving the app', () => {
        const onRefresh = vi.fn();
        const onSelectNews = vi.fn();
        render(
            <TerminalNewsPanel
                symbol="2330.TW"
                items={SAMPLE_ITEMS}
                loading={false}
                error={null}
                language="zh"
                onRefresh={onRefresh}
                onSelectNews={onSelectNews}
            />,
        );

        const cards = screen.getAllByTestId('terminal-news-item');
        expect(cards).toHaveLength(2);
        expect(cards[0].tagName).toBe('BUTTON');
        expect(cards[0]).toHaveTextContent('台積電2029先進封裝路線圖拆解');
        expect(cards[0]).toHaveTextContent('Yahoo財經');
        expect(cards[0]).toHaveTextContent('TSM');
        expect(cards[1]).toHaveTextContent('摘要');

        fireEvent.click(cards[0]);
        expect(onSelectNews).toHaveBeenCalledTimes(1);
        expect(onSelectNews).toHaveBeenCalledWith(SAMPLE_ITEMS[0]);

        fireEvent.click(screen.getByTestId('news-refresh-btn'));
        expect(onRefresh).toHaveBeenCalledTimes(1);
    });

    it('renders empty state and error retry cleanly', () => {
        const onRefresh = vi.fn();
        const onSelectNews = vi.fn();
        const { rerender } = render(
            <TerminalNewsPanel
                symbol="NVDA"
                items={[]}
                loading={false}
                error={null}
                language="en"
                onRefresh={onRefresh}
                onSelectNews={onSelectNews}
            />,
        );
        expect(screen.getByTestId('terminal-news-empty')).toBeInTheDocument();

        rerender(
            <TerminalNewsPanel
                symbol="NVDA"
                items={[]}
                loading={false}
                error="Feed offline"
                language="en"
                onRefresh={onRefresh}
                onSelectNews={onSelectNews}
            />,
        );
        fireEvent.click(screen.getByTestId('news-retry-btn'));
        expect(onRefresh).toHaveBeenCalledTimes(1);
    });
});
