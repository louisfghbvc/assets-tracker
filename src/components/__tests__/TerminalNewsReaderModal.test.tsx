import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TerminalNewsReaderModal } from '../TerminalNewsReaderModal';
import * as terminalInsights from '../../services/terminalInsights';
import type { StockNewsItem } from '../../services/terminalInsights';

const SAMPLE_ITEM: StockNewsItem = {
    id: 'tv-1',
    title: '美股異動｜英偉達跌超1%創逾19個月新低，總市值跌破3萬億美元',
    link: 'https://www.gelonghui.com/news/5378791',
    storyUrl: 'https://tw.tradingview.com/news/gelonghui:1/',
    publisher: 'Gelonghui',
    publishedAt: Date.parse('2026-12-15T23:09:00+08:00'),
    relatedTickers: ['NVDA', 'TSM'],
    isFlash: true,
    source: 'tradingview',
};

describe('TerminalNewsReaderModal', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('renders full inline article paragraphs without cover image, supports footer back and swipe-right close', async () => {
        vi.spyOn(terminalInsights, 'fetchNewsArticle').mockResolvedValue({
            url: 'https://www.gelonghui.com/news/5378791',
            paragraphs: [
                '英偉達 (NVDA.US) 跌 1.3%，最低觸及 122.02 美元。',
                '多家大行下調對英偉達的目標價，分析師持續關注雲端客戶資本支出。',
            ],
            imageUrl: 'https://s3.tradingview.com/promo-news.png',
            tags: ['Gelonghui', '半導體'],
            fetchedAt: Date.now(),
        });

        const onClose = vi.fn();
        const onSelectSymbol = vi.fn();

        render(
            <TerminalNewsReaderModal
                item={SAMPLE_ITEM}
                activeSymbol="NVDA"
                language="zh"
                onClose={onClose}
                onSelectSymbol={onSelectSymbol}
            />,
        );

        expect(screen.getByTestId('news-reader-loading')).toBeInTheDocument();
        await waitFor(() => expect(screen.getByTestId('news-reader-body')).toBeInTheDocument());

        expect(screen.getByTestId('news-reader-title')).toHaveTextContent('美股異動｜英偉達跌超1%');
        expect(screen.getByTestId('news-reader-body')).toHaveTextContent('最低觸及 122.02 美元');
        expect(screen.getByTestId('news-reader-body')).toHaveTextContent('多家大行下調對英偉達的目標價');
        expect(document.querySelector('.news-reader-hero-img')).toBeNull();
        expect(screen.queryByTestId('news-reader-fallback-notice')).toBeNull();

        fireEvent.click(screen.getByTestId('news-reader-ticker-TSM'));
        expect(onSelectSymbol).toHaveBeenCalledWith('TSM');

        fireEvent.click(screen.getByTestId('news-reader-back'));
        expect(onClose).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByTestId('news-reader-footer-back'));
        expect(onClose).toHaveBeenCalledTimes(2);

        const sheet = screen.getByTestId('news-reader-modal');
        fireEvent.touchStart(sheet, { touches: [{ clientX: 20, clientY: 200 }] });
        fireEvent.touchEnd(sheet, { changedTouches: [{ clientX: 160, clientY: 210 }] });
        expect(onClose).toHaveBeenCalledTimes(3);

        fireEvent.keyDown(document, { key: 'Escape' });
        expect(onClose).toHaveBeenCalledTimes(4);
    });

    it('renders safe excerpt fallback notice and original link CTA for paywalled articles', async () => {
        vi.spyOn(terminalInsights, 'fetchNewsArticle').mockResolvedValue({
            url: 'https://tw.tradingview.com/news/reuters:1/',
            paragraphs: ['亞洲市場對 AI 盈利前景轉趨謹慎。'],
            isPaywallExcerpt: true,
            fetchedAt: Date.now(),
        });

        render(
            <TerminalNewsReaderModal
                item={{
                    id: 'reuters-1',
                    title: 'Reuters AI Market Analysis',
                    link: 'https://tw.tradingview.com/news/reuters:1/',
                    publisher: 'Reuters',
                    publishedAt: Date.now(),
                    isPaywall: true,
                    source: 'tradingview',
                }}
                activeSymbol="2330.TW"
                language="zh"
                onClose={vi.fn()}
            />,
        );

        await waitFor(() => expect(screen.getByTestId('news-reader-fallback-notice')).toBeInTheDocument());
        expect(screen.getByTestId('news-reader-body')).toHaveTextContent('亞洲市場對 AI 盈利前景轉趨謹慎');
        const originalCta = screen.getByTestId('news-reader-original-cta');
        expect(originalCta).toHaveAttribute('href', 'https://tw.tradingview.com/news/reuters:1/');
        expect(originalCta).toHaveAttribute('target', '_blank');
        expect(originalCta).toHaveAttribute('rel', 'noopener noreferrer');
    });
});
