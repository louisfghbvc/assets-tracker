import Fuse from 'fuse.js';
import { fetchJsonWithFallback } from './proxy';
import {
    enrichResultName,
    formatBilingualName,
    hasCjkCharacters,
    searchLocalBilingualCatalog,
    type BilingualStockEntry,
} from '../data/bilingualStockCatalog';

export interface SearchResult {
    symbol: string;
    name: string;
    market: 'TW' | 'US' | 'Crypto';
    type: 'stock' | 'crypto';
}

function catalogEntryToSearchResult(entry: BilingualStockEntry): SearchResult | null {
    if (entry.market === 'Index' || entry.type === 'index') return null;
    return {
        symbol: entry.symbol,
        name: formatBilingualName(entry),
        market: entry.market,
        type: entry.type,
    };
}

function mergeRankedResults(
    query: string,
    localResults: SearchResult[],
    remoteResults: SearchResult[],
): SearchResult[] {
    const mergedByKey = new Map<string, SearchResult>();
    const orderedKeys: string[] = [];

    const upsert = (item: SearchResult, source: 'local' | 'remote') => {
        const key = item.symbol.trim().toUpperCase();
        if (!key) return;
        const enrichedName = enrichResultName(item.symbol, item.name);
        const existing = mergedByKey.get(key);
        if (!existing) {
            mergedByKey.set(key, { ...item, name: enrichedName });
            orderedKeys.push(key);
            return;
        }
        // Prefer local bilingual name or official CJK remote name over English-only Yahoo name
        if (source === 'remote' && hasCjkCharacters(item.name) && !hasCjkCharacters(existing.name)) {
            mergedByKey.set(key, { ...existing, name: enrichedName });
        } else if (source === 'local' && hasCjkCharacters(enrichedName) && !hasCjkCharacters(existing.name)) {
            mergedByKey.set(key, { ...existing, name: enrichedName });
        }
    };

    // Prefer remote official TWSE/TPEx hits first when deduplicating names, while keeping local ranking ahead
    for (const item of localResults) upsert(item, 'local');
    for (const item of remoteResults) upsert(item, 'remote');

    const localKeySet = new Set(localResults.map((r) => r.symbol.trim().toUpperCase()));
    const localOrdered = orderedKeys
        .filter((k) => localKeySet.has(k))
        .map((k) => mergedByKey.get(k)!);
    const remoteOnly = orderedKeys
        .filter((k) => !localKeySet.has(k))
        .map((k) => mergedByKey.get(k)!);

    if (remoteOnly.length === 0) {
        return localOrdered.slice(0, 15);
    }

    const fuse = new Fuse(remoteOnly, {
        keys: ['symbol', 'name'],
        threshold: 0.4,
        includeScore: true,
    });
    const fuzzyRemote = fuse.search(query);
    const rankedRemote = fuzzyRemote.length > 0 ? fuzzyRemote.map((r) => r.item) : remoteOnly.slice(0, 10);

    return [...localOrdered, ...rankedRemote].slice(0, 15);
}

export const searchService = {
    async search(query: string, market: 'TW' | 'US' | 'Crypto'): Promise<SearchResult[]> {
        const trimmed = query.trim();
        if (!trimmed) return [];

        try {
            const localResults = searchLocalBilingualCatalog(trimmed, market, 12)
                .map(catalogEntryToSearchResult)
                .filter((x): x is SearchResult => x !== null);

            let remoteResults: SearchResult[] = [];

            if (market === 'TW') {
                // For TW, combine TWSE (official), TPEx (OTC), and Yahoo (Fuzzy backup)
                const [twseResults, tpexResults, yahooResults] = await Promise.all([
                    this.searchTW(trimmed),
                    this.searchTPEx(trimmed),
                    this.searchYahoo(trimmed, 'TW'),
                ]);
                remoteResults = [...twseResults, ...tpexResults, ...yahooResults];
            } else {
                const yahooQuery =
                    hasCjkCharacters(trimmed) && localResults.length > 0
                        ? localResults[0].symbol.replace(/-USD(T)?$/i, '')
                        : trimmed;
                remoteResults = await this.searchYahoo(yahooQuery, market);
            }

            return mergeRankedResults(trimmed, localResults, remoteResults);
        } catch (error) {
            console.error("Search failed:", error);
            return [];
        }
    },

    async searchAll(query: string): Promise<SearchResult[]> {
        const trimmed = query.trim();
        if (!trimmed) return [];

        try {
            const localResults = searchLocalBilingualCatalog(trimmed, 'ALL', 12)
                .map(catalogEntryToSearchResult)
                .filter((x): x is SearchResult => x !== null);

            const isCjkOrDigit = hasCjkCharacters(trimmed) || /^\d/.test(trimmed);
            const firstNonTwLocal = localResults.find((item) => item.market !== 'TW');
            const yahooQuery =
                hasCjkCharacters(trimmed) && firstNonTwLocal
                    ? firstNonTwLocal.symbol.replace(/-USD(T)?$/i, '')
                    : trimmed;

            let remoteResults: SearchResult[] = [];
            if (isCjkOrDigit) {
                const [twseResults, tpexResults, yahooResults] = await Promise.all([
                    this.searchTW(trimmed),
                    this.searchTPEx(trimmed),
                    this.searchYahoo(yahooQuery, 'US'),
                ]);
                remoteResults = [...twseResults, ...tpexResults, ...yahooResults];
            } else {
                remoteResults = await this.searchYahoo(yahooQuery, 'US');
            }

            return mergeRankedResults(trimmed, localResults, remoteResults);
        } catch (error) {
            console.error("Cross-market search failed:", error);
            return [];
        }
    },

    async searchTW(query: string): Promise<SearchResult[]> {
        const url = `https://www.twse.com.tw/zh/api/codeQuery?query=${encodeURIComponent(query)}`;

        try {
            const { data } = await fetchJsonWithFallback<any>(url, { timeoutMs: 5000 });
            if (!data) return [];

            return (data.suggestions || []).map((s: string) => {
                const parts = s.trim().split(/\s+/);
                const symbolOnly = parts[0];
                const nameOnly = parts.slice(1).join(' ');

                return {
                    symbol: `${symbolOnly}.TW`,
                    name: nameOnly,
                    market: 'TW',
                    type: 'stock'
                };
            });
        } catch (e) {
            console.error("TWSE search failed:", e);
            return [];
        }
    },

    async searchTPEx(query: string): Promise<SearchResult[]> {
        const url = `https://www.tpex.org.tw/www/zh-tw/api/codeQuery?type=all&query=${encodeURIComponent(query)}`;

        try {
            const { data } = await fetchJsonWithFallback<any>(url, { timeoutMs: 5000 });
            if (!data) return [];

            // Structure: { suggestions: [ { data: ["3293 鈊象\t3293"], type: "上櫃公司" } ] }
            return (data.suggestions || []).flatMap((group: any) =>
                (group.data || []).map((s: string) => {
                    const parts = s.trim().split(/\s+/);
                    const symbolOnly = parts[0];
                    const nameOnly = parts.slice(1, -1).join(' ').split('\t')[0] || parts.slice(1).join(' ').split('\t')[0];

                    return {
                        symbol: `${symbolOnly}.TWO`,
                        name: nameOnly,
                        market: 'TW' as const,
                        type: 'stock' as const
                    };
                })
            );
        } catch (e) {
            console.error("TPEx search failed:", e);
            return [];
        }
    },

    async searchYahoo(query: string, market: 'TW' | 'US' | 'Crypto'): Promise<SearchResult[]> {
        const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=15&lang=zh-Hant-TW&region=TW`;

        try {
            const { data } = await fetchJsonWithFallback<any>(url, { timeoutMs: 5000 });
            if (!data) return [];

            return (data.quotes || [])
                .filter((q: any) => q.quoteType === 'EQUITY' || q.quoteType === 'CRYPTOCURRENCY' || q.quoteType === 'ETF')
                .map((q: any) => {
                    let type: 'stock' | 'crypto' = q.quoteType === 'CRYPTOCURRENCY' ? 'crypto' : 'stock';
                    let detectedMarket: 'TW' | 'US' | 'Crypto' = market;

                    if (q.symbol.endsWith('.TW') || q.symbol.endsWith('.TWO')) detectedMarket = 'TW';
                    else if (type === 'crypto') detectedMarket = 'Crypto';
                    else detectedMarket = 'US';

                    return {
                        symbol: q.symbol,
                        name: q.shortname || q.longname || q.symbol,
                        market: detectedMarket,
                        type: type
                    };
                });
        } catch (e) {
            console.error("Yahoo search failed:", e);
            return [];
        }
    }
};
