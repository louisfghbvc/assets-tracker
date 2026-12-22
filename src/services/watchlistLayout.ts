import { normalizeTerminalSymbol, symbolsMatch } from './terminalData';

export const WATCHLIST_LAYOUT_KEY = 'terminal_watchlist_layout_v1';

export interface WatchlistGroup {
    id: string;
    title: string;
    collapsed?: boolean;
    symbols: string[];
}

export interface WatchlistLayout {
    version: 1;
    ungroupedOrder: string[];
    ungroupedCollapsed?: boolean;
    groups: WatchlistGroup[];
}

export interface WatchlistSection<T extends { symbol: string }> {
    id: string | null;
    title: string;
    collapsed: boolean;
    isCustomGroup: boolean;
    entries: T[];
}

export function createEmptyWatchlistLayout(): WatchlistLayout {
    return {
        version: 1,
        ungroupedOrder: [],
        ungroupedCollapsed: false,
        groups: [],
    };
}

function normalizeSymbolList(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    const result: string[] = [];
    for (const item of raw) {
        if (typeof item !== 'string') continue;
        const norm = normalizeTerminalSymbol(item);
        if (!norm) continue;
        if (result.some((existing) => symbolsMatch(existing, norm))) continue;
        result.push(norm);
    }
    return result;
}

export function loadWatchlistLayout(): WatchlistLayout {
    try {
        const raw = localStorage.getItem(WATCHLIST_LAYOUT_KEY);
        if (!raw) return createEmptyWatchlistLayout();
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return createEmptyWatchlistLayout();
        }

        const assigned: string[] = [];
        const groups: WatchlistGroup[] = [];
        const seenGroupIds = new Set<string>();

        if (Array.isArray(parsed.groups)) {
            for (const g of parsed.groups) {
                if (!g || typeof g !== 'object') continue;
                const id = typeof g.id === 'string' && g.id.trim() ? g.id.trim() : '';
                const title = typeof g.title === 'string' && g.title.trim() ? g.title.trim() : '';
                if (!id || !title || seenGroupIds.has(id)) continue;
                seenGroupIds.add(id);

                const groupSymbols: string[] = [];
                for (const sym of normalizeSymbolList(g.symbols)) {
                    if (assigned.some((existing) => symbolsMatch(existing, sym))) continue;
                    assigned.push(sym);
                    groupSymbols.push(sym);
                }

                groups.push({
                    id,
                    title,
                    collapsed: Boolean(g.collapsed),
                    symbols: groupSymbols,
                });
            }
        }

        const ungroupedOrder: string[] = [];
        for (const sym of normalizeSymbolList(parsed.ungroupedOrder)) {
            if (assigned.some((existing) => symbolsMatch(existing, sym))) continue;
            if (ungroupedOrder.some((existing) => symbolsMatch(existing, sym))) continue;
            ungroupedOrder.push(sym);
        }

        return {
            version: 1,
            ungroupedOrder,
            ungroupedCollapsed: Boolean(parsed.ungroupedCollapsed),
            groups,
        };
    } catch {
        return createEmptyWatchlistLayout();
    }
}

export function saveWatchlistLayout(layout: WatchlistLayout): void {
    try {
        localStorage.setItem(WATCHLIST_LAYOUT_KEY, JSON.stringify(layout));
    } catch {
        // Ignore storage quota or private browsing errors
    }
}

export function createGroup(
    layout: WatchlistLayout,
    title: string,
): { layout: WatchlistLayout; groupId: string } {
    const trimmed = title.trim();
    if (!trimmed) {
        return { layout, groupId: '' };
    }
    const groupId = `grp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const nextGroup: WatchlistGroup = {
        id: groupId,
        title: trimmed,
        collapsed: false,
        symbols: [],
    };
    return {
        layout: {
            ...layout,
            groups: [...layout.groups, nextGroup],
        },
        groupId,
    };
}

export function renameGroup(
    layout: WatchlistLayout,
    groupId: string,
    title: string,
): WatchlistLayout {
    const trimmed = title.trim();
    if (!trimmed) return layout;
    let changed = false;
    const groups = layout.groups.map((g) => {
        if (g.id !== groupId) return g;
        if (g.title === trimmed) return g;
        changed = true;
        return { ...g, title: trimmed };
    });
    return changed ? { ...layout, groups } : layout;
}

export function deleteGroup(
    layout: WatchlistLayout,
    groupId: string,
): WatchlistLayout {
    const target = layout.groups.find((g) => g.id === groupId);
    if (!target) return layout;
    const remainingGroups = layout.groups.filter((g) => g.id !== groupId);
    const nextUngrouped = [...layout.ungroupedOrder];
    for (const sym of target.symbols) {
        if (!nextUngrouped.some((existing) => symbolsMatch(existing, sym))) {
            nextUngrouped.push(sym);
        }
    }
    return {
        ...layout,
        ungroupedOrder: nextUngrouped,
        groups: remainingGroups,
    };
}

export function toggleGroupCollapsed(
    layout: WatchlistLayout,
    groupId: string | null,
): WatchlistLayout {
    if (groupId === null) {
        return {
            ...layout,
            ungroupedCollapsed: !layout.ungroupedCollapsed,
        };
    }
    let changed = false;
    const groups = layout.groups.map((g) => {
        if (g.id !== groupId) return g;
        changed = true;
        return { ...g, collapsed: !g.collapsed };
    });
    return changed ? { ...layout, groups } : layout;
}

export function reorderGroup(
    layout: WatchlistLayout,
    groupId: string,
    toIndex: number,
): WatchlistLayout {
    const fromIndex = layout.groups.findIndex((g) => g.id === groupId);
    if (fromIndex === -1) return layout;
    const clampedTo = Math.max(0, Math.min(toIndex, layout.groups.length - 1));
    if (clampedTo === fromIndex) return layout;
    const nextGroups = [...layout.groups];
    const [moved] = nextGroups.splice(fromIndex, 1);
    nextGroups.splice(clampedTo, 0, moved);
    return {
        ...layout,
        groups: nextGroups,
    };
}

export function moveSymbolInLayout(
    layout: WatchlistLayout,
    symbol: string,
    targetGroupId: string | null,
    targetIndex: number,
    currentSectionSymbols: string[],
): WatchlistLayout {
    const norm = normalizeTerminalSymbol(symbol);
    if (!norm) return layout;

    const resolvedTargetGroupId =
        targetGroupId !== null && layout.groups.some((g) => g.id === targetGroupId)
            ? targetGroupId
            : null;

    const savedTargetSymbols =
        resolvedTargetGroupId === null
            ? layout.ungroupedOrder
            : (layout.groups.find((g) => g.id === resolvedTargetGroupId)?.symbols ?? []);

    const reconciledTarget: string[] = [];
    for (const sym of savedTargetSymbols) {
        const cleaned = normalizeTerminalSymbol(sym);
        if (!cleaned || symbolsMatch(cleaned, norm)) continue;
        if (!reconciledTarget.some((existing) => symbolsMatch(existing, cleaned))) {
            reconciledTarget.push(cleaned);
        }
    }
    for (const sym of currentSectionSymbols) {
        const cleaned = normalizeTerminalSymbol(sym);
        if (!cleaned || symbolsMatch(cleaned, norm)) continue;
        if (!reconciledTarget.some((existing) => symbolsMatch(existing, cleaned))) {
            reconciledTarget.push(cleaned);
        }
    }

    const clampedIndex = Math.max(0, Math.min(targetIndex, reconciledTarget.length));
    reconciledTarget.splice(clampedIndex, 0, norm);

    const nextGroups = layout.groups.map((g) => {
        if (g.id === resolvedTargetGroupId) {
            return { ...g, symbols: reconciledTarget };
        }
        return {
            ...g,
            symbols: g.symbols.filter((sym) => !symbolsMatch(sym, norm)),
        };
    });

    const nextUngrouped =
        resolvedTargetGroupId === null
            ? reconciledTarget
            : layout.ungroupedOrder.filter((sym) => !symbolsMatch(sym, norm));

    return {
        ...layout,
        ungroupedOrder: nextUngrouped,
        groups: nextGroups,
    };
}

function orderBySymbolList<T extends { symbol: string }>(entries: T[], order: string[]): T[] {
    if (order.length === 0 || entries.length <= 1) return entries;
    const result: T[] = [];
    const remaining = [...entries];

    for (const sym of order) {
        const idx = remaining.findIndex((entry) => symbolsMatch(entry.symbol, sym));
        if (idx !== -1) {
            result.push(remaining.splice(idx, 1)[0]);
        }
    }
    return [...result, ...remaining];
}

export function buildWatchlistSections<T extends { symbol: string }>(
    entries: T[],
    layout: WatchlistLayout,
    options: {
        includeEmptyGroups: boolean;
        includeEmptyUngrouped?: boolean;
        ungroupedTitle: string;
    },
): WatchlistSection<T>[] {
    if (layout.groups.length === 0) {
        return [
            {
                id: null,
                title: '',
                collapsed: false,
                isCustomGroup: false,
                entries: orderBySymbolList(entries, layout.ungroupedOrder),
            },
        ];
    }

    const remaining = [...entries];
    const sections: WatchlistSection<T>[] = [];

    for (const group of layout.groups) {
        const groupEntries: T[] = [];
        for (const sym of group.symbols) {
            const idx = remaining.findIndex((entry) => symbolsMatch(entry.symbol, sym));
            if (idx !== -1) {
                groupEntries.push(remaining.splice(idx, 1)[0]);
            }
        }
        if (groupEntries.length === 0 && !options.includeEmptyGroups) continue;
        sections.push({
            id: group.id,
            title: group.title,
            collapsed: Boolean(group.collapsed),
            isCustomGroup: true,
            entries: groupEntries,
        });
    }

    const ungroupedEntries = orderBySymbolList(remaining, layout.ungroupedOrder);
    if (ungroupedEntries.length > 0 || options.includeEmptyUngrouped) {
        sections.push({
            id: null,
            title: options.ungroupedTitle,
            collapsed: Boolean(layout.ungroupedCollapsed),
            isCustomGroup: false,
            entries: ungroupedEntries,
        });
    }

    return sections;
}
