import { beforeEach, describe, expect, it } from 'vitest';
import {
    WATCHLIST_LAYOUT_KEY,
    buildWatchlistSections,
    createEmptyWatchlistLayout,
    createGroup,
    deleteGroup,
    loadWatchlistLayout,
    moveSymbolInLayout,
    renameGroup,
    reorderGroup,
    saveWatchlistLayout,
    toggleGroupCollapsed,
} from '../watchlistLayout';

describe('watchlistLayout', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('returns empty layout by default and recovers cleanly from corrupted JSON', () => {
        expect(loadWatchlistLayout()).toEqual(createEmptyWatchlistLayout());

        localStorage.setItem(WATCHLIST_LAYOUT_KEY, '{not-valid-json');
        expect(loadWatchlistLayout()).toEqual(createEmptyWatchlistLayout());

        localStorage.setItem(WATCHLIST_LAYOUT_KEY, JSON.stringify(['wrong-shape']));
        expect(loadWatchlistLayout()).toEqual(createEmptyWatchlistLayout());
    });

    it('persists, normalizes, and deduplicates symbols across groups and ungroupedOrder', () => {
        localStorage.setItem(
            WATCHLIST_LAYOUT_KEY,
            JSON.stringify({
                version: 1,
                ungroupedOrder: ['nvda', '2330', 'AAPL', '2330.TW'],
                ungroupedCollapsed: true,
                groups: [
                    { id: 'g1', title: '  AI  ', collapsed: false, symbols: ['nvda', 'NVDA', 'tsla'] },
                    { id: 'g1', title: 'Duplicate ID', symbols: ['MSFT'] },
                    { id: 'g2', title: 'TW', collapsed: true, symbols: ['TW:2330', 'TSLA', '0050'] },
                ],
            }),
        );

        const loaded = loadWatchlistLayout();
        expect(loaded.ungroupedCollapsed).toBe(true);
        expect(loaded.groups).toEqual([
            { id: 'g1', title: 'AI', collapsed: false, symbols: ['NVDA', 'TSLA'] },
            { id: 'g2', title: 'TW', collapsed: true, symbols: ['2330.TW', '0050'] },
        ]);
        expect(loaded.ungroupedOrder).toEqual(['AAPL']);

        saveWatchlistLayout(loaded);
        expect(loadWatchlistLayout()).toEqual(loaded);
    });

    it('creates, renames, reorders, collapses, and deletes groups without losing symbols', () => {
        const empty = createEmptyWatchlistLayout();
        expect(createGroup(empty, '   ')).toEqual({ layout: empty, groupId: '' });

        const c1 = createGroup(empty, 'AI 核心');
        const c2 = createGroup(c1.layout, '台股觀察');
        expect(c2.layout.groups.map((g) => g.title)).toEqual(['AI 核心', '台股觀察']);

        let layout = renameGroup(c2.layout, c1.groupId, 'AI 主力');
        expect(layout.groups[0].title).toBe('AI 主力');
        expect(renameGroup(layout, c1.groupId, '   ')).toBe(layout);

        layout = moveSymbolInLayout(layout, 'NVDA', c1.groupId, 0, []);
        layout = moveSymbolInLayout(layout, 'TSLA', c1.groupId, 1, ['NVDA']);
        layout = moveSymbolInLayout(layout, '2330.TW', c2.groupId, 0, []);

        layout = reorderGroup(layout, c2.groupId, 0);
        expect(layout.groups.map((g) => g.id)).toEqual([c2.groupId, c1.groupId]);

        layout = toggleGroupCollapsed(layout, c1.groupId);
        expect(layout.groups[1].collapsed).toBe(true);
        layout = toggleGroupCollapsed(layout, null);
        expect(layout.ungroupedCollapsed).toBe(true);

        layout = deleteGroup(layout, c1.groupId);
        expect(layout.groups.map((g) => g.id)).toEqual([c2.groupId]);
        expect(layout.ungroupedOrder).toEqual(['NVDA', 'TSLA']);
    });

    it('handles intra-group, ungrouped, and cross-group symbol moves cleanly', () => {
        const c1 = createGroup(createEmptyWatchlistLayout(), 'Group 1');
        const c2 = createGroup(c1.layout, 'Group 2');

        // Reorder within ungrouped when ungroupedOrder starts empty
        let layout = moveSymbolInLayout(c2.layout, 'A', null, 2, ['A', 'B', 'C']);
        expect(layout.ungroupedOrder).toEqual(['B', 'C', 'A']);

        // Move ungrouped -> empty group
        layout = moveSymbolInLayout(layout, 'B', c1.groupId, 0, []);
        expect(layout.groups[0].symbols).toEqual(['B']);
        expect(layout.ungroupedOrder).toEqual(['C', 'A']);

        // Move ungrouped -> populated group at specific index
        layout = moveSymbolInLayout(layout, 'C', c1.groupId, 0, ['B']);
        layout = moveSymbolInLayout(layout, 'A', c1.groupId, 1, ['C', 'B']);
        expect(layout.groups[0].symbols).toEqual(['C', 'A', 'B']);
        expect(layout.ungroupedOrder).toEqual([]);

        // Reorder within same group (move down and up)
        layout = moveSymbolInLayout(layout, 'C', c1.groupId, 2, ['C', 'A', 'B']);
        expect(layout.groups[0].symbols).toEqual(['A', 'B', 'C']);
        layout = moveSymbolInLayout(layout, 'C', c1.groupId, 0, ['A', 'B', 'C']);
        expect(layout.groups[0].symbols).toEqual(['C', 'A', 'B']);

        // Cross-group move
        layout = moveSymbolInLayout(layout, 'A', c2.groupId, 0, []);
        expect(layout.groups[0].symbols).toEqual(['C', 'B']);
        expect(layout.groups[1].symbols).toEqual(['A']);

        // Move back to ungrouped
        layout = moveSymbolInLayout(layout, 'A', null, 0, []);
        expect(layout.groups[1].symbols).toEqual([]);
        expect(layout.ungroupedOrder).toEqual(['A']);
    });

    it('builds flat list without custom groups and respects includeEmptyGroups when filtered', () => {
        const entries = [
            { symbol: 'NVDA' },
            { symbol: '2330.TW' },
            { symbol: 'TSLA' },
        ];

        const flat = buildWatchlistSections(
            entries,
            { version: 1, ungroupedOrder: ['TSLA', 'NVDA'], groups: [] },
            { includeEmptyGroups: true, ungroupedTitle: '未分組' },
        );
        expect(flat).toHaveLength(1);
        expect(flat[0].id).toBeNull();
        expect(flat[0].entries.map((e) => e.symbol)).toEqual(['TSLA', 'NVDA', '2330.TW']);

        const c1 = createGroup(createEmptyWatchlistLayout(), 'AI');
        const c2 = createGroup(c1.layout, 'Empty');
        const groupedLayout = moveSymbolInLayout(c2.layout, 'NVDA', c1.groupId, 0, []);

        const withEmpty = buildWatchlistSections(entries, groupedLayout, {
            includeEmptyGroups: true,
            ungroupedTitle: '未分組',
        });
        expect(withEmpty.map((s) => s.title)).toEqual(['AI', 'Empty', '未分組']);
        expect(withEmpty[0].entries.map((e) => e.symbol)).toEqual(['NVDA']);
        expect(withEmpty[1].entries).toEqual([]);
        expect(withEmpty[2].entries.map((e) => e.symbol)).toEqual(['2330.TW', 'TSLA']);

        const hideEmpty = buildWatchlistSections(entries, groupedLayout, {
            includeEmptyGroups: false,
            ungroupedTitle: '未分組',
        });
        expect(hideEmpty.map((s) => s.title)).toEqual(['AI', '未分組']);
    });
});
