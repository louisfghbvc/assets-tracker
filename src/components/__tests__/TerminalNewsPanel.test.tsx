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
        source: 'yahoo-search',
    },
];

describe('TerminalNewsPanel', () => {
    it('renders external news cards with target=_blank and safe rel attributes', () => {
        const onRefresh = vi.fn();
        render(
            <TerminalNewsPanel
                symbol="2330.TW"
                items={SAMPLE_ITEMS}
                loading={false}
                error={null}
                language="zh"
                onRefresh={onRefresh}
            />,
        );

        const card = screen.getByTestId('terminal-news-item');
        expect(card).toHaveAttribute('href', 'https://tw.stock.yahoo.com/news/tsmc-cowos.html');
        expect(card).toHaveAttribute('target', '_blank');
        expect(card).toHaveAttribute('rel', 'noopener noreferrer');
        expect(card).toHaveTextContent('台積電2029先進封裝路線圖拆解');
        expect(card).toHaveTextContent('Yahoo財經');
        expect(card).toHaveTextContent('TSM');

        fireEvent.click(screen.getByTestId('news-refresh-btn'));
        expect(onRefresh).toHaveBeenCalledTimes(1);
    });

    it('renders empty state and error retry cleanly', () => {
        const onRefresh = vi.fn();
        const { rerender } = render(
            <TerminalNewsPanel
                symbol="NVDA"
                items={[]}
                loading={false}
                error={null}
                language="en"
                onRefresh={onRefresh}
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
            />,
        );
        fireEvent.click(screen.getByTestId('news-retry-btn'));
        expect(onRefresh).toHaveBeenCalledTimes(1);
    });
});
