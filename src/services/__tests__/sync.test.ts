import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { db } from '../../db/database';
import { googleSheetsService } from '../googleSheets';
import { syncService } from '../sync';

describe('syncService parsePortfolioRows — purchaseDate', () => {
    it('round trips explicit lot metadata and parses poolAsOfDate as numeric Unix ms', () => {
        const expectedDateMs = new Date(2026, 0, 25).getTime();
        const rows = [
            ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source', 'PurchaseDate', 'DateReadable', 'BuyKind', 'AccountId', 'Currency', 'PoolAsOfDate'],
            ['r1', '2330.TW', 'TSMC', 'stock', 'TW', '10', '100', '1', 'auto', '2', '', 'dca', 'main', 'TWD', '2026-01-25'],
            ['r2', '2330.TW', 'TSMC', 'stock', 'TW', '2', '110', '1', 'manual', '', '', '', '', '', 1700000000000],
            ['r3', '2330.TW', 'TSMC', 'stock', 'TW', '1', '120', '1', 'manual', '', '', '', '', '', ''],
        ];
        const parsed = syncService.parsePortfolioRows(rows);
        expect(parsed[0]).toMatchObject({ buyKind: 'dca', accountId: 'main', currency: 'TWD', poolAsOfDate: expectedDateMs });
        expect(typeof parsed[0].poolAsOfDate).toBe('number');
        expect(parsed[1].poolAsOfDate).toBe(1700000000000);
        expect(parsed[2]).toMatchObject({ buyKind: 'unknown', accountId: undefined, currency: undefined, poolAsOfDate: undefined });
    });

    it('does not let AccountId overwrite RecordId during parsing', () => {
        const rows = [
            ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source', 'BuyKind', 'AccountId'],
            ['record-1', '2330.TW', 'TSMC', 'stock', 'TW', '1', '10', '1', 'manual', 'dca', 'id'],
        ];
        expect(syncService.parsePortfolioRows(rows)[0]).toMatchObject({ recordId: 'record-1', accountId: 'id' });
    });
    it('detects purchaseDate column by "purchase" in header', () => {
        const rows = [
            ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source', 'PurchaseDate'],
            ['r1', 'AAPL', 'Apple', 'stock', 'US', '10', '150', '1700000000000', 'manual', '1700000000000'],
        ];
        // @ts-ignore
        const parsed = syncService.parsePortfolioRows(rows);
        expect(parsed).toHaveLength(1);
        expect(parsed[0].purchaseDate).toBe(1700000000000);
    });

    it('uses column 9 for purchaseDate in fallback colMap when no header row', () => {
        // No row matching 'symbol'/'ticker'/'代碼', so headerIndex stays -1 and fallback colMap is used
        const rows = [
            ['r1', 'AAPL', 'Apple', 'stock', 'US', '10', '150', '1700000000000', 'manual', '1700000000000'],
        ];
        // @ts-ignore
        const parsed = syncService.parsePortfolioRows(rows);
        expect(parsed).toHaveLength(1);
        expect(parsed[0].purchaseDate).toBe(1700000000000);
    });

    it('returns undefined for purchaseDate when column value is empty string', () => {
        const rows = [
            ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source', 'PurchaseDate'],
            ['r1', 'AAPL', 'Apple', 'stock', 'US', '10', '150', '1700000000000', 'manual', ''],
        ];
        // @ts-ignore
        const parsed = syncService.parsePortfolioRows(rows);
        expect(parsed[0].purchaseDate).toBeUndefined();
    });

    it('returns undefined for purchaseDate when value is not a number', () => {
        const rows = [
            ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source', 'PurchaseDate'],
            ['r1', 'AAPL', 'Apple', 'stock', 'US', '10', '150', '1700000000000', 'manual', 'not-a-number'],
        ];
        // @ts-ignore
        const parsed = syncService.parsePortfolioRows(rows);
        expect(parsed[0].purchaseDate).toBeUndefined();
    });

    it('preserves epoch-0 purchaseDate instead of converting to undefined', () => {
        const rows = [
            ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source', 'PurchaseDate'],
            ['r1', 'AAPL', 'Apple', 'stock', 'US', '10', '150', '1700000000000', 'manual', '0'],
        ];
        // @ts-ignore
        const parsed = syncService.parsePortfolioRows(rows);
        expect(parsed[0].purchaseDate).toBe(0);
    });

    it('returns undefined when purchaseDate column is absent from header', () => {
        const rows = [
            ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source'],
            ['r1', 'AAPL', 'Apple', 'stock', 'US', '10', '150', '1700000000000', 'manual'],
        ];
        // @ts-ignore
        const parsed = syncService.parsePortfolioRows(rows);
        expect(parsed[0].purchaseDate).toBeUndefined();
    });

    it('CRITICAL: DateReadable header in K col does NOT overwrite purchaseDate colMap', () => {
        // If K col header were named 'PurchaseDateReadable', sync.ts includes('purchase') would map
        // colMap.purchaseDate to K (index 10), causing parseInt('2024-01-15') = 2024 to silently
        // corrupt all purchaseDates on restore. 'DateReadable' must NOT trigger this.
        const rows = [
            ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source', 'PurchaseDate', 'DateReadable'],
            ['r1', 'AAPL', 'Apple', 'stock', 'US', '10', '150', '1700000000000', 'manual', '1700000000000', '2023-11-14'],
        ];
        // @ts-ignore
        const parsed = syncService.parsePortfolioRows(rows);
        expect(parsed[0].purchaseDate).toBe(1700000000000); // Must be Unix ms from J col, not 2023 from K col
    });
});

describe('syncService history parsing', () => {
    it('should parse history rows with notes correctly', () => {
        const rows = [
            ['Date', 'TotalValue', 'Currency', 'Note'],
            ['2024-01-01', '100000', 'TWD', 'New Year Fund'],
            ['2024-01-02', '105000', 'TWD', 'Profit from BTC'],
        ];

        // @ts-ignore - access private method for testing
        const parsed = syncService.parseHistoryRows(rows);

        expect(parsed.length).toBe(2);
        expect(parsed[0]).toEqual({
            date: '2024-01-01',
            totalValue: 100000,
            currency: 'TWD',
            note: 'New Year Fund'
        });
        expect(parsed[1].note).toBe('Profit from BTC');
    });

    it('should handle legacy history rows without note column', () => {
        const rows = [
            ['Date', 'TotalValue', 'Currency'],
            ['2024-01-01', '100000', 'TWD'],
        ];

        // @ts-ignore
        const parsed = syncService.parseHistoryRows(rows);

        expect(parsed.length).toBe(1);
        expect(parsed[0].date).toBe('2024-01-01');
        expect(parsed[0].note).toBeUndefined();
    });

    it('should handle rows with different column orders', () => {
        const rows = [
            ['Note', 'Currency', 'TotalValue', 'Date'],
            ['Buy Stock', 'TWD', '200000', '2024-02-01'],
        ];

        // @ts-ignore
        const parsed = syncService.parseHistoryRows(rows);

        expect(parsed.length).toBe(1);
        expect(parsed[0]).toEqual({
            date: '2024-02-01',
            totalValue: 200000,
            currency: 'TWD',
            note: 'Buy Stock'
        });
    });

    it('should normalize numeric values with commas', () => {
        const rows = [
            ['Date', 'TotalValue', 'Currency'],
            ['2024-01-01', '1,000,000', 'TWD'],
        ];

        // @ts-ignore
        const parsed = syncService.parseHistoryRows(rows);

        expect(parsed[0].totalValue).toBe(1000000);
    });
});

describe('syncService upload / download conflict protection & float tolerance', () => {
    beforeEach(async () => {
        vi.clearAllMocks();
        localStorage.clear();
        await db.delete();
        await db.open();
        vi.spyOn(googleSheetsService, 'findOrCreateSpreadsheet').mockResolvedValue('sheet-1');
        vi.spyOn(googleSheetsService, 'getExistingSheetTitles').mockResolvedValue(new Set(['Portfolio', 'ExchangeConfigs', 'History', 'SellRecords']));
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await db.delete();
    });

    it('uploads cleanly and tolerates 15-sig-fig floating-point rounding on readback', async () => {
        const cost = 119466 / 93;
        await db.assets.add({
            recordId: 'lot-1',
            symbol: '2330.TW',
            name: 'Synthetic',
            type: 'stock',
            market: 'TW',
            quantity: 93,
            cost,
            lastUpdated: 100,
            source: 'manual',
            buyKind: 'dca',
            accountId: 'main',
            currency: 'TWD',
            purchaseDate: 1700000000000,
        });
        const emptyRemote = { Portfolio: [['RecordId']], ExchangeConfigs: [], History: [], SellRecords: [] };
        const roundedReadback = syncService.buildSyncSnapshot(await db.assets.toArray(), [], [], []);
        // Simulate Google Sheets rounding to 12 decimal places
        roundedReadback.Portfolio[1][6] = Number(cost.toPrecision(12));

        vi.spyOn(googleSheetsService, 'getSyncSnapshot')
            .mockResolvedValueOnce(emptyRemote)
            .mockResolvedValueOnce(roundedReadback);
        const writeSpy = vi.spyOn(googleSheetsService, 'writeSyncSnapshot').mockResolvedValue({} as any);

        const res = await syncService.upload('tok');
        expect(res.success).toBe(true);
        expect(writeSpy).toHaveBeenCalledTimes(1);
        expect(localStorage.getItem('google_sync_baseline:sheet-1')).toBeTruthy();
    });

    it('returns SYNC_CONFLICT when remote has data without baseline, and allows forceOverwrite', async () => {
        await db.assets.add({
            recordId: 'local-1',
            symbol: '2330.TW',
            name: 'Synthetic',
            type: 'stock',
            market: 'TW',
            quantity: 10,
            cost: 100,
            lastUpdated: 1,
            source: 'manual',
        });
        const populatedRemote = syncService.buildSyncSnapshot([
            {
                recordId: 'remote-1', symbol: '2330.TW', name: 'Synthetic', type: 'stock', market: 'TW',
                quantity: 12, cost: 100, lastUpdated: 1, source: 'manual',
            },
        ], [], [], []);

        vi.spyOn(googleSheetsService, 'getSyncSnapshot').mockResolvedValue(populatedRemote);
        const writeSpy = vi.spyOn(googleSheetsService, 'writeSyncSnapshot').mockResolvedValue({} as any);

        const blocked = await syncService.upload('tok');
        expect(blocked.success).toBe(false);
        expect(blocked.code).toBe('SYNC_CONFLICT');
        expect(writeSpy).not.toHaveBeenCalled();

        const afterWrite = syncService.buildSyncSnapshot(await db.assets.toArray(), [], [], []);
        vi.spyOn(googleSheetsService, 'getSyncSnapshot')
            .mockResolvedValueOnce(populatedRemote)
            .mockResolvedValueOnce(afterWrite);
        const forced = await syncService.upload('tok', { forceOverwrite: true });
        expect(forced.success).toBe(true);
        expect(writeSpy).toHaveBeenCalledTimes(1);
    });

    it('blocks upload when extension column contains unknown user data', async () => {
        await db.assets.add({
            recordId: 'local-1', symbol: '2330.TW', name: 'Synthetic', type: 'stock', market: 'TW',
            quantity: 10, cost: 100, lastUpdated: 1, source: 'manual',
        });
        const unknownColRemote = {
            Portfolio: [
                ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source', 'PurchaseDate', 'DateReadable', 'CustomNote'],
                ['r1', '2330.TW', 'Synthetic', 'stock', 'TW', 10, 100, 1, 'manual', '', '', 'keep-me'],
            ],
            ExchangeConfigs: [], History: [], SellRecords: [],
        };
        vi.spyOn(googleSheetsService, 'getSyncSnapshot').mockResolvedValue(unknownColRemote);
        const res = await syncService.upload('tok', { forceOverwrite: true });
        expect(res.success).toBe(false);
        expect(res.code).toBe('SYNC_CONFLICT');
    });

    it('blocks download with LOCAL_RECONCILIATION_PENDING and allows explicit discard override', async () => {
        await db.sellRecords.add({
            recordId: 'rec-1',
            symbol: '2330.TW',
            name: 'Synthetic',
            market: 'TW',
            soldQuantity: 2,
            avgCostAtSale: 100,
            sellPrice: 120,
            sellDate: 1000,
            realizedGain: 40,
            reconciliation: {
                reference: 'rec-1',
                mode: 'deduct',
                accountId: 'main',
                currency: 'TWD',
                confirmedBasis: 200,
                allocations: [],
            },
        });
        vi.spyOn(googleSheetsService, 'fetchPortfolio').mockResolvedValue([['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source']]);
        vi.spyOn(googleSheetsService, 'fetchExchanges').mockResolvedValue([]);
        vi.spyOn(googleSheetsService, 'fetchHistory').mockResolvedValue([]);
        vi.spyOn(googleSheetsService, 'fetchSellRecords').mockResolvedValue([['RecordId', 'Symbol']]);

        const blocked = await syncService.download('tok');
        expect(blocked.success).toBe(false);
        expect(blocked.code).toBe('LOCAL_RECONCILIATION_PENDING');
        expect(await db.sellRecords.count()).toBe(1);

        const overridden = await syncService.download('tok', { allowDiscardLocalReconciliation: true });
        expect(overridden.success).toBe(true);
        expect(await db.sellRecords.count()).toBe(0);
    });

    it('fails closed on corrupt reconciliation JSON during download', async () => {
        vi.spyOn(googleSheetsService, 'fetchPortfolio').mockResolvedValue([]);
        vi.spyOn(googleSheetsService, 'fetchExchanges').mockResolvedValue([]);
        vi.spyOn(googleSheetsService, 'fetchHistory').mockResolvedValue([]);
        vi.spyOn(googleSheetsService, 'fetchSellRecords').mockResolvedValue([
            ['RecordId', 'Symbol', 'Name', 'Market', 'SoldQuantity', 'AvgCostAtSale', 'SellPrice', 'SellDate', 'PurchaseDateSnapshot', 'HoldingDays', 'ExchangeRateAtSale', 'RealizedGain', 'RealizedGainTWD', 'Fees', 'SellDateReadable', 'PurchaseDateSnapshotReadable', 'Reconciliation'],
            ['sr1', '2330.TW', 'Synthetic', 'TW', 1, 100, 120, 1000, '', '', '', 20, '', '', '', '', '{bad-json'],
        ]);
        const res = await syncService.download('tok');
        expect(res.success).toBe(false);
        expect(res.code).toBe('INVALID_RECONCILIATION');
    });
});
