import { db, type HistoryRecord, type SellRecord } from "../db/database";
import { cellsEqualTolerant, googleSheetsService, snapshotsEqualManaged } from "./googleSheets";

export type SyncErrorCode =
    | 'UNAUTHORIZED'
    | 'SYNC_CONFLICT'
    | 'LOCAL_RECONCILIATION_PENDING'
    | 'SYNC_VERIFY_FAILED'
    | 'INVALID_RECONCILIATION';

export interface SyncResult {
    success: boolean;
    count?: number;
    error?: string;
    code?: SyncErrorCode;
}

const syncBaselineKey = (spreadsheetId: string) => `google_sync_baseline:${spreadsheetId}`;

const snapshotFingerprint = (snapshot: Record<string, any[][]>) => {
    const value = JSON.stringify(snapshot);
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) {
        hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
    }
    return (hash >>> 0).toString(16);
};

const populated = (snapshot: Record<string, any[][]>) => Object.values(snapshot).some(rows => rows.length > 1);

function parseTimestampMs(raw: unknown): number | undefined {
    if (raw === undefined || raw === null || raw === '') return undefined;
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
    const str = String(raw).trim();
    if (!str) return undefined;
    if (/^-?\d+(?:\.\d+)?$/.test(str)) {
        const parsed = Number(str);
        return Number.isFinite(parsed) ? Math.trunc(parsed) : undefined;
    }
    const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (isoMatch) {
        const y = Number(isoMatch[1]);
        const m = Number(isoMatch[2]);
        const d = Number(isoMatch[3]);
        return new Date(y, m - 1, d).getTime();
    }
    return undefined;
}

function classifySyncError(error: any): { error: string; code?: SyncErrorCode } {
    const message = error?.message || String(error);
    if (message === 'UNAUTHORIZED') return { error: message, code: 'UNAUTHORIZED' };
    if (message.startsWith('SYNC_CONFLICT')) return { error: message, code: 'SYNC_CONFLICT' };
    if (message.startsWith('LOCAL_RECONCILIATION_PENDING')) return { error: message, code: 'LOCAL_RECONCILIATION_PENDING' };
    if (message.startsWith('SYNC_VERIFY_FAILED')) return { error: message, code: 'SYNC_VERIFY_FAILED' };
    if (message.startsWith('INVALID_RECONCILIATION')) return { error: message, code: 'INVALID_RECONCILIATION' };
    return { error: message };
}

export const syncService = {
    async upload(accessToken: string, options?: { forceOverwrite?: boolean }): Promise<SyncResult> {
        try {
            const spreadsheetId = await googleSheetsService.findOrCreateSpreadsheet(accessToken);
            if (!spreadsheetId) throw new Error("Could not find or create spreadsheet");

            const localAssets = await db.assets.toArray();
            const localExchanges = await db.exchangeConfigs.toArray();
            const localHistory = await db.history.toArray();
            const localSellRecords = await db.sellRecords.toArray();

            // Patch missing recordIds for legacy data
            for (const asset of localAssets) {
                if (!asset.recordId && asset.id) {
                    const newId = `${Date.now()}-${asset.symbol}-${Math.random().toString(36).slice(2, 11)}`;
                    await db.assets.update(asset.id, { recordId: newId });
                    asset.recordId = newId;
                }
            }

            const remote = await googleSheetsService.getSyncSnapshot(accessToken, spreadsheetId);
            const baseline = localStorage.getItem(syncBaselineKey(spreadsheetId));
            const snapshot = this.buildSyncSnapshot(localAssets, localExchanges, localHistory, localSellRecords);

            if (snapshotsEqualManaged(remote, snapshot)) {
                localStorage.setItem(syncBaselineKey(spreadsheetId), snapshotFingerprint(remote));
                return { success: true, count: localAssets.length };
            }

            if (
                !options?.forceOverwrite
                && ((baseline && snapshotFingerprint(remote) !== baseline) || (!baseline && populated(remote)))
            ) {
                throw new Error('SYNC_CONFLICT: 雲端資料已變更或尚未下載，請先下載比對，或確認強制覆蓋雲端');
            }

            for (const [name, rows] of Object.entries(remote) as Array<[string, any[][]]>) {
                if (rows.length >= 10000) {
                    throw new Error(`SYNC_CONFLICT: ${name} 工作表超過安全同步範圍`);
                }
                const extensionHeaders: Record<string, Record<number, string>> = {
                    Portfolio: { 11: 'buykind', 12: 'accountid', 13: 'currency', 14: 'poolasofdate' },
                    SellRecords: { 16: 'reconciliation' },
                };
                const expected = extensionHeaders[name] || {};
                for (const index of Object.keys(expected).map(Number)) {
                    const recognized = rows[0]?.[index]?.toString().trim().toLowerCase() === expected[index];
                    if (!recognized && rows.some(row => row[index] !== '' && row[index] !== null && row[index] !== undefined)) {
                        throw new Error(`SYNC_CONFLICT: ${name} 延伸欄位 ${index + 1} 已有未知資料`);
                    }
                }
            }

            await googleSheetsService.writeSyncSnapshot(accessToken, spreadsheetId, snapshot, remote);
            const verified = await googleSheetsService.getSyncSnapshot(accessToken, spreadsheetId);
            if (!snapshotsEqualManaged(verified, snapshot)) {
                throw new Error('SYNC_VERIFY_FAILED: 雲端回讀與本機資料不一致');
            }
            localStorage.setItem(syncBaselineKey(spreadsheetId), snapshotFingerprint(verified));

            await db.syncLogs.add({
                lastSyncTime: Date.now(),
                status: 'success',
                message: `Uploaded ${localAssets.length} assets and ${localExchanges.length} exchanges to cloud`
            });

            return { success: true, count: localAssets.length };
        } catch (error: any) {
            console.error("Upload failed:", error);
            return { success: false, ...classifySyncError(error) };
        }
    },

    buildSyncSnapshot(assets: any[], configs: any[], history: HistoryRecord[], sells: SellRecord[]) {
        return {
            Portfolio: [
                ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source', 'PurchaseDate', 'DateReadable', 'BuyKind', 'AccountId', 'Currency', 'PoolAsOfDate'],
                ...assets.map(a => [
                    a.recordId,
                    a.symbol,
                    a.name,
                    a.type,
                    a.market,
                    a.quantity,
                    a.cost,
                    a.lastUpdated,
                    a.source,
                    a.purchaseDate ?? '',
                    a.purchaseDate ? new Date(a.purchaseDate).toLocaleDateString('sv') : '',
                    a.buyKind ?? 'unknown',
                    a.accountId ?? '',
                    a.currency ?? '',
                    a.poolAsOfDate ?? '',
                ]),
            ],
            ExchangeConfigs: [
                ['ExchangeName', 'ApiKey', 'ApiSecret', 'LastSynced'],
                ...configs.map(c => [c.exchangeName, c.apiKey, c.apiSecret, c.lastSynced || '']),
            ],
            History: [
                ['Date', 'TotalValue', 'Currency', 'Note'],
                ...history.map(h => [h.date, h.totalValue, h.currency, h.note || '']),
            ],
            SellRecords: [
                ['RecordId', 'Symbol', 'Name', 'Market', 'SoldQuantity', 'AvgCostAtSale', 'SellPrice', 'SellDate', 'PurchaseDateSnapshot', 'HoldingDays', 'ExchangeRateAtSale', 'RealizedGain', 'RealizedGainTWD', 'Fees', 'SellDateReadable', 'PurchaseDateSnapshotReadable', 'Reconciliation'],
                ...sells.map(r => [
                    r.recordId,
                    r.symbol,
                    r.name,
                    r.market,
                    r.soldQuantity,
                    r.avgCostAtSale,
                    r.sellPrice,
                    r.sellDate,
                    r.purchaseDateSnapshot ?? '',
                    r.holdingDays ?? '',
                    r.exchangeRateAtSale ?? '',
                    r.realizedGain,
                    r.realizedGainTWD ?? '',
                    r.fees ?? '',
                    r.sellDate ? new Date(r.sellDate).toLocaleDateString('sv') : '',
                    r.purchaseDateSnapshot ? new Date(r.purchaseDateSnapshot).toLocaleDateString('sv') : '',
                    r.reconciliation ? JSON.stringify(r.reconciliation) : '',
                ]),
            ],
        };
    },

    async download(accessToken: string, options?: { allowDiscardLocalReconciliation?: boolean }): Promise<SyncResult> {
        try {
            const spreadsheetId = await googleSheetsService.findOrCreateSpreadsheet(accessToken);
            if (!spreadsheetId) throw new Error("Cloud database not found");

            const existingSheets = await googleSheetsService.getExistingSheetTitles(accessToken, spreadsheetId);

            // Fetch all sheets concurrently
            const [allRows, exchangeRows, historyRows, sellRecordRows] = await Promise.all([
                googleSheetsService.fetchPortfolio(accessToken, spreadsheetId, existingSheets),
                googleSheetsService.fetchExchanges(accessToken, spreadsheetId, existingSheets),
                googleSheetsService.fetchHistory(accessToken, spreadsheetId, existingSheets),
                googleSheetsService.fetchSellRecords(accessToken, spreadsheetId, existingSheets),
            ]);
            const remoteSnapshot = {
                Portfolio: allRows,
                ExchangeConfigs: exchangeRows,
                History: historyRows,
                SellRecords: sellRecordRows,
            };

            const portfolioAssets = this.parsePortfolioRows(allRows);
            const importedExchanges = this.parseExchangeRows(exchangeRows);
            const importedHistory = this.parseHistoryRows(historyRows);
            const importedSellRecords = this.parseSellRecordRows(sellRecordRows);

            if (!options?.allowDiscardLocalReconciliation) {
                const importedSellById = new Map(importedSellRecords.map(record => [record.recordId, record]));
                const localSellRecords = await db.sellRecords.toArray();
                const unsyncedReconciliation = localSellRecords.find(record => {
                    if (!record.reconciliation) return false;
                    const cloud = importedSellById.get(record.recordId);
                    if (!cloud || !cloud.reconciliation) return true;
                    return !cellsEqualTolerant(JSON.stringify(cloud.reconciliation), JSON.stringify(record.reconciliation), true);
                });
                if (unsyncedReconciliation) {
                    throw new Error('LOCAL_RECONCILIATION_PENDING: 本機有尚未同步的賣出對帳，已停止下載以免覆蓋');
                }
            }

            // Update local database
            await db.transaction('rw', [db.assets, db.exchangeConfigs, db.syncLogs, db.history, db.sellRecords], async () => {
                await db.assets.clear();
                if (portfolioAssets.length > 0) await db.assets.bulkAdd(portfolioAssets);

                await db.exchangeConfigs.clear();
                if (importedExchanges.length > 0) await db.exchangeConfigs.bulkAdd(importedExchanges);

                // --- History Merge Logic ---
                const localHistory = await db.history.toArray();
                const mergedHistory: HistoryRecord[] = [...importedHistory];

                // Check local records for notes that might not be in the cloud
                for (const localRec of localHistory) {
                    const cloudMatchIdx = mergedHistory.findIndex(h => h.date === localRec.date);

                    if (cloudMatchIdx === -1) {
                        mergedHistory.push(localRec);
                    } else if (localRec.note && localRec.note.trim() !== '' && !localRec.note.startsWith('Auto-')) {
                        const cloudRec = mergedHistory[cloudMatchIdx];
                        if (!cloudRec.note || cloudRec.note.trim() === '' || cloudRec.note.startsWith('Auto-')) {
                            mergedHistory[cloudMatchIdx] = {
                                ...cloudRec,
                                note: localRec.note
                            };
                        }
                    }
                }

                await db.history.clear();
                if (mergedHistory.length > 0) {
                    await db.history.bulkAdd(mergedHistory);
                }

                await db.sellRecords.clear();
                if (importedSellRecords.length > 0) await db.sellRecords.bulkAdd(importedSellRecords);

                await db.syncLogs.add({
                    lastSyncTime: Date.now(),
                    status: 'success',
                    message: `Restored ${portfolioAssets.length} assets, ${importedExchanges.length} exchanges, ${importedHistory.length} history records, and ${importedSellRecords.length} sell records`
                });
            });
            localStorage.setItem(syncBaselineKey(spreadsheetId), snapshotFingerprint(remoteSnapshot));

            return { success: true, count: portfolioAssets.length };
        } catch (error: any) {
            console.error("Download failed:", error);
            return { success: false, ...classifySyncError(error) };
        }
    },

    parsePortfolioRows(allRows: any[]) {
        if (allRows.length === 0) return [];

        let headerIndex = -1;
        let colMap: Record<string, number> = {};

        for (let i = 0; i < Math.min(allRows.length, 5); i++) {
            const row = allRows[i].map((c: any) => c.toString().toLowerCase().trim());
            if (row.includes('symbol') || row.includes('ticker') || row.includes('代碼')) {
                headerIndex = i;
                row.forEach((cell: string, idx: number) => {
                    if (cell.includes('symbol') || cell.includes('ticker') || cell.includes('代碼')) colMap.symbol = idx;
                    if (cell === 'recordid' || cell === '唯一標識') colMap.recordId = idx;
                    if (cell.includes('name') || cell.includes('名稱')) colMap.name = idx;
                    if (cell.includes('type') || cell.includes('類型')) colMap.type = idx;
                    if (cell.includes('market') || cell.includes('市場')) colMap.market = idx;
                    if (cell.includes('quantity') || cell.includes('qty') || cell.includes('數量')) colMap.quantity = idx;
                    if (cell.includes('cost') || cell.includes('成本')) colMap.cost = idx;
                    if (cell.includes('updated') || cell.includes('time') || cell.includes('更新時間')) colMap.lastUpdated = idx;
                    if (cell.includes('source') || cell.includes('來源')) colMap.source = idx;
                    if (cell.includes('purchase') || cell.includes('purchasedate')) colMap.purchaseDate = idx;
                    if (cell === 'buykind') colMap.buyKind = idx;
                    if (cell === 'accountid') colMap.accountId = idx;
                    if (cell === 'currency') colMap.currency = idx;
                    if (cell === 'poolasofdate') colMap.poolAsOfDate = idx;
                });
                break;
            }
        }

        if (headerIndex === -1) {
            colMap = { recordId: 0, symbol: 1, name: 2, type: 3, market: 4, quantity: 5, cost: 6, lastUpdated: 7, source: 8, purchaseDate: 9 };
        }

        if (colMap.symbol === undefined) return [];

        const dataRows = allRows.slice(headerIndex + 1);
        return dataRows.map((rawRow: any) => {
            // Pre-process: Handle case where a row might be a single string containing tabs (pasted data)
            let row = rawRow;
            if (row.length === 1 && row[0]?.toString().includes('\t')) {
                row = row[0].toString().split('\t');
            }

            const symbol = row[colMap.symbol]?.toString().trim() || "";
            if (!symbol || symbol.toLowerCase() === 'symbol' || symbol.toLowerCase() === 'ticker') return null;

            const rawRecordId = colMap.recordId !== undefined ? row[colMap.recordId]?.toString().trim() : null;
            const recordId = (!rawRecordId || rawRecordId === "(留空)" || rawRecordId === "留空" || rawRecordId === "")
                ? `manual-${Date.now()}-${symbol}-${Math.random().toString(36).slice(2, 7)}`
                : rawRecordId;

            // Infer Market
            let market = colMap.market !== undefined ? row[colMap.market]?.toString().toUpperCase().trim() : null;
            if (!market || !['TW', 'US', 'CRYPTO'].includes(market)) {
                const s = symbol.toUpperCase();
                if (symbol.endsWith(".TW") || symbol.endsWith(".TWO")) market = "TW";
                else if (['BTC', 'ETH', 'SOL', 'USDT', 'BNB', 'XRP', 'ADA', 'DOGE'].some(c => s.includes(c))) market = "Crypto";
                else market = "US";
            }

            // Infer Type
            let type = colMap.type !== undefined ? row[colMap.type]?.toString().toLowerCase().trim() : null;
            if (!type || !['stock', 'crypto', 'other'].includes(type)) {
                type = (market === "Crypto") ? "crypto" : "stock";
            }

            // Normalization: Ensure Crypto symbols are SYMBOL-USD format
            let normalizedSymbol = symbol;
            if (market?.toUpperCase() === "CRYPTO" && !normalizedSymbol.includes("-")) {
                normalizedSymbol = `${normalizedSymbol}-USD`;
            }

            const rawBuyKind = colMap.buyKind !== undefined ? row[colMap.buyKind]?.toString().trim() : '';

            return {
                recordId,
                symbol: normalizedSymbol,
                name: (colMap.name !== undefined ? row[colMap.name]?.toString().trim() : null) || symbol,
                type: type as 'stock' | 'crypto' | 'other',
                market: market as 'TW' | 'US' | 'Crypto',
                quantity: parseFloat(row[colMap.quantity]?.toString().replace(/,/g, '')) || 0,
                cost: parseFloat(row[colMap.cost]?.toString().replace(/,/g, '')) || 0,
                lastUpdated: parseInt(row[colMap.lastUpdated]) || Date.now(),
                source: (row[colMap.source]?.toString().trim() || 'manual') as any,
                purchaseDate: (() => { const p = parseInt(row[colMap.purchaseDate], 10); return colMap.purchaseDate !== undefined && !isNaN(p) ? p : undefined; })(),
                buyKind: (['manual', 'dca', 'unknown'].includes(rawBuyKind) ? rawBuyKind : 'unknown') as 'manual' | 'dca' | 'unknown',
                accountId: colMap.accountId !== undefined ? (row[colMap.accountId]?.toString().trim() || undefined) : undefined,
                currency: colMap.currency !== undefined ? (row[colMap.currency]?.toString().trim().toUpperCase() || undefined) : undefined,
                poolAsOfDate: colMap.poolAsOfDate !== undefined ? parseTimestampMs(row[colMap.poolAsOfDate]) : undefined,
            };
        }).filter((asset): asset is any => asset !== null);
    },

    parseExchangeRows(allRows: any[]) {
        if (allRows.length === 0) return [];

        let headerIndex = -1;
        let colMap: Record<string, number> = {};

        for (let i = 0; i < Math.min(allRows.length, 5); i++) {
            const row = allRows[i].map((c: any) => c.toString().toLowerCase().trim());
            if (row.includes('exchangename') || row.includes('apikey')) {
                headerIndex = i;
                row.forEach((cell: string, idx: number) => {
                    if (cell.includes('exchange')) colMap.exchangeName = idx;
                    if (cell.includes('key')) colMap.apiKey = idx;
                    if (cell.includes('secret')) colMap.apiSecret = idx;
                    if (cell.includes('synced')) colMap.lastSynced = idx;
                });
                break;
            }
        }

        if (headerIndex === -1) return [];

        const dataRows = allRows.slice(headerIndex + 1);
        return dataRows.map((row: any) => {
            if (!row[colMap.exchangeName] || !row[colMap.apiKey]) return null;
            return {
                exchangeName: row[colMap.exchangeName].toString().toLowerCase().trim() as any,
                apiKey: row[colMap.apiKey].toString().trim(),
                apiSecret: row[colMap.apiSecret]?.toString().trim() || '',
                lastSynced: parseInt(row[colMap.lastSynced]) || 0
            };
        }).filter(c => c !== null);
    },

    parseSellRecordRows(allRows: any[]): Omit<SellRecord, 'id'>[] {
        if (allRows.length === 0) return [];

        let headerIndex = -1;
        let colMap: Record<string, number> = {};

        for (let i = 0; i < Math.min(allRows.length, 5); i++) {
            const row = allRows[i].map((c: any) => c.toString().toLowerCase().trim());
            if (row.includes('recordid') || row.includes('symbol')) {
                headerIndex = i;
                row.forEach((cell: string, idx: number) => {
                    if (cell === 'recordid') colMap.recordId = idx;
                    if (cell === 'symbol') colMap.symbol = idx;
                    if (cell === 'name') colMap.name = idx;
                    if (cell === 'market') colMap.market = idx;
                    if (cell === 'soldquantity') colMap.soldQuantity = idx;
                    if (cell === 'avgcostatsale') colMap.avgCostAtSale = idx;
                    if (cell === 'sellprice') colMap.sellPrice = idx;
                    if (cell === 'selldate') colMap.sellDate = idx;
                    if (cell === 'purchasedatesnapshot') colMap.purchaseDateSnapshot = idx;
                    if (cell === 'holdingdays') colMap.holdingDays = idx;
                    if (cell === 'exchangerateatsale') colMap.exchangeRateAtSale = idx;
                    if (cell === 'realizedgain') colMap.realizedGain = idx;
                    if (cell === 'realizedgaintwd') colMap.realizedGainTWD = idx;
                    if (cell === 'fees') colMap.fees = idx;
                    if (cell === 'reconciliation') colMap.reconciliation = idx;
                });
                break;
            }
        }

        if (headerIndex === -1 || colMap.symbol === undefined) return [];

        const dataRows = allRows.slice(headerIndex + 1);
        return dataRows.map((row: any): Omit<SellRecord, 'id'> | null => {
            const symbol = row[colMap.symbol]?.toString().trim();
            if (!symbol) return null;
            const pNum = (idx: number | undefined) => {
                if (idx === undefined) return undefined;
                const v = parseFloat(row[idx]);
                return isNaN(v) ? undefined : v;
            };
            const pInt = (idx: number | undefined) => {
                if (idx === undefined) return undefined;
                const v = parseInt(row[idx], 10);
                return isNaN(v) ? undefined : v;
            };
            return {
                recordId: row[colMap.recordId]?.toString().trim() || `restored-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                symbol,
                name: row[colMap.name]?.toString().trim() || symbol,
                market: (row[colMap.market]?.toString().trim() as 'TW' | 'US' | 'Crypto') || 'US',
                soldQuantity: pNum(colMap.soldQuantity) ?? 0,
                avgCostAtSale: pNum(colMap.avgCostAtSale) ?? 0,
                sellPrice: pNum(colMap.sellPrice) ?? 0,
                sellDate: pInt(colMap.sellDate) ?? Date.now(),
                purchaseDateSnapshot: pInt(colMap.purchaseDateSnapshot),
                holdingDays: pNum(colMap.holdingDays),
                exchangeRateAtSale: pNum(colMap.exchangeRateAtSale),
                realizedGain: pNum(colMap.realizedGain) ?? 0,
                realizedGainTWD: pNum(colMap.realizedGainTWD),
                fees: pNum(colMap.fees),
                reconciliation: (() => {
                    if (colMap.reconciliation === undefined || !row[colMap.reconciliation]) return undefined;
                    try {
                        return JSON.parse(row[colMap.reconciliation]);
                    } catch {
                        throw new Error('INVALID_RECONCILIATION: 雲端賣出對帳格式錯誤，已停止下載');
                    }
                })(),
            };
        }).filter((r): r is Omit<SellRecord, 'id'> => r !== null);
    },

    parseHistoryRows(allRows: any[]): HistoryRecord[] {
        if (allRows.length === 0) return [];

        let headerIndex = -1;
        let colMap: Record<string, number> = {};

        for (let i = 0; i < Math.min(allRows.length, 5); i++) {
            const row = allRows[i].map((c: any) => c.toString().toLowerCase().trim());
            if (row.includes('date')) {
                headerIndex = i;
                row.forEach((cell: string, idx: number) => {
                    if (cell.includes('date')) colMap.date = idx;
                    if (cell.includes('value')) colMap.totalValue = idx;
                    if (cell.includes('currency')) colMap.currency = idx;
                    if (cell.includes('note')) colMap.note = idx;
                });
                break;
            }
        }

        if (headerIndex === -1) return [];

        const dataRows = allRows.slice(headerIndex + 1);
        return dataRows.map((row: any): HistoryRecord | null => {
            if (!row[colMap.date] || !row[colMap.totalValue]) return null;
            return {
                date: row[colMap.date].toString().trim(),
                totalValue: parseFloat(row[colMap.totalValue].toString().replace(/,/g, '')) || 0,
                currency: row[colMap.currency]?.toString().trim() || 'TWD',
                note: colMap.note !== undefined ? row[colMap.note]?.toString().trim() : undefined
            };
        }).filter((h): h is HistoryRecord => h !== null);
    }
};
