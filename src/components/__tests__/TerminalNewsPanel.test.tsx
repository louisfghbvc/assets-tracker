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

    it('paginates 20 items at a time, triggers Tier 2 Load More Sources when exhausted, and prefetches on hover/press', () => {
        const manyItems: StockNewsItem[] = Array.from({ length: 45 }, (_, idx) => ({
            id: `n-${idx}`,
            title: `News Headline #${idx + 1}`,
            link: `https://example.com/news/${idx}`,
            publisher: 'Reuters',
            publishedAt: Date.now() - idx * 60_000,
            source: 'tradingview',
        }));

        const onRefresh = vi.fn();
        const onSelectNews = vi.fn();
        const onLoadMoreSources = vi.fn();
        const onPrefetchNews = vi.fn();

        const { rerender } = render(
            <TerminalNewsPanel
                symbol="NVDA"
                items={manyItems}
                loading={false}
                hasMoreSources={true}
                error={null}
                language="zh"
                onRefresh={onRefresh}
                onSelectNews={onSelectNews}
                onLoadMoreSources={onLoadMoreSources}
                onPrefetchNews={onPrefetchNews}
            />,
        );

        // Initially shows first 20 cards and buffered remaining count (25)
        expect(screen.getAllByTestId('terminal-news-item')).toHaveLength(20);
        const loadMoreBtn = screen.getByTestId('news-load-more-btn');
        expect(loadMoreBtn).toHaveTextContent('還有 25 則');

        // Pointer down / hover triggers article prefetch
        fireEvent.pointerDown(screen.getAllByTestId('terminal-news-item')[0]);
        expect(onPrefetchNews).toHaveBeenCalledWith(manyItems[0]);

        // First click reveals 40 cards (5 remaining)
        fireEvent.click(loadMoreBtn);
        expect(screen.getAllByTestId('terminal-news-item')).toHaveLength(40);
        expect(screen.getByTestId('news-load-more-btn')).toHaveTextContent('還有 5 則');
        expect(onLoadMoreSources).not.toHaveBeenCalled();

        // Second click reveals all 45 cards and switches CTA to Tier 2 source load
        fireEvent.click(screen.getByTestId('news-load-more-btn'));
        expect(screen.getAllByTestId('terminal-news-item')).toHaveLength(45);
        expect(screen.getByTestId('news-load-more-btn')).toHaveTextContent('載入更多來源新聞');

        // Third click triggers Tier 2 onLoadMoreSources
        fireEvent.click(screen.getByTestId('news-load-more-btn'));
        expect(onLoadMoreSources).toHaveBeenCalledTimes(1);

        // Once extra sources finish, footer displays final count message
        rerender(
            <TerminalNewsPanel
                symbol="NVDA"
                items={manyItems}
                loading={false}
                hasMoreSources={false}
                error={null}
                language="zh"
                onRefresh={onRefresh}
                onSelectNews={onSelectNews}
                onLoadMoreSources={onLoadMoreSources}
                onPrefetchNews={onPrefetchNews}
            />,
        );
        expect(screen.queryByTestId('news-load-more-btn')).not.toBeInTheDocument();
        expect(screen.getByTestId('news-all-loaded')).toHaveTextContent('已顯示全部 45 則新聞');
    });
});
