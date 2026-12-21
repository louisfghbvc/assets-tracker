import { describe, it, expect } from 'vitest';
import {
    enrichResultName,
    formatBilingualName,
    hasCjkCharacters,
    normalizeSearchText,
    searchLocalBilingualCatalog,
} from '../bilingualStockCatalog';

describe('bilingualStockCatalog', () => {
    it('normalizes full-width Latin text and detects CJK characters', () => {
        expect(normalizeSearchText('  ＮＶＤＡ  ')).toBe('nvda');
        expect(hasCjkCharacters('輝達')).toBe(true);
        expect(hasCjkCharacters('NVDA')).toBe(false);
    });

    it('matches Chinese traditional and simplified names to US stocks', () => {
        expect(searchLocalBilingualCatalog('輝達', 'US')[0]?.symbol).toBe('NVDA');
        expect(searchLocalBilingualCatalog('英偉達', 'ALL')[0]?.symbol).toBe('NVDA');
        expect(searchLocalBilingualCatalog('特斯拉', 'ALL')[0]?.symbol).toBe('TSLA');
        expect(searchLocalBilingualCatalog('蘋果', 'ALL')[0]?.symbol).toBe('AAPL');
        expect(searchLocalBilingualCatalog('微軟', 'ALL')[0]?.symbol).toBe('MSFT');
    });

    it('matches Chinese names to cryptocurrencies', () => {
        expect(searchLocalBilingualCatalog('比特幣', 'ALL')[0]?.symbol).toBe('BTC-USD');
        expect(searchLocalBilingualCatalog('以太坊', 'Crypto')[0]?.symbol).toBe('ETH-USD');
    });

    it('matches English names and tickers to Taiwan stocks and ETFs', () => {
        const tsmcHits = searchLocalBilingualCatalog('TSMC', 'ALL').map((e) => e.symbol);
        expect(tsmcHits).toContain('2330.TW');
        expect(tsmcHits).toContain('TSM');

        expect(searchLocalBilingualCatalog('MediaTek', 'TW')[0]?.symbol).toBe('2454.TW');
        expect(searchLocalBilingualCatalog('台灣50', 'TW')[0]?.symbol).toBe('0050.TW');

        const spHits = searchLocalBilingualCatalog('標普', 'ALL').map((e) => e.symbol);
        expect(spHits).toContain('SPY');
        expect(spHits).toContain('VOO');
    });

    it('ranks exact numeric code match first without noisy substring matches', () => {
        const hits = searchLocalBilingualCatalog('2330', 'TW');
        expect(hits.map((e) => e.symbol)).toEqual(['2330.TW']);
    });

    it('supports full-width ticker queries like ＮＶＤＡ', () => {
        expect(searchLocalBilingualCatalog('ＮＶＤＡ', 'ALL')[0]?.symbol).toBe('NVDA');
    });

    it('formats and enriches bilingual names without duplicating existing text', () => {
        expect(formatBilingualName({ nameEn: 'NVIDIA', nameZh: '輝達', market: 'US' })).toBe('NVIDIA · 輝達');
        expect(formatBilingualName({ nameEn: 'TSMC', nameZh: '台積電', market: 'TW' })).toBe('台積電 · TSMC');
        expect(enrichResultName('NVDA', 'NVIDIA Corporation')).toBe('NVIDIA Corporation · 輝達');
        expect(enrichResultName('2330.TW', '台積電')).toBe('台積電 · TSMC');
        expect(enrichResultName('NVDA', 'NVIDIA · 輝達')).toBe('NVIDIA · 輝達');
    });
});
