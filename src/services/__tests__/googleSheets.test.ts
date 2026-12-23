import { describe, it, expect, vi, beforeEach } from 'vitest';
import { googleSheetsService, snapshotsEqualManaged } from '../googleSheets';

describe('googleSheetsService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        globalThis.fetch = vi.fn();
        localStorage.clear();
    });

    it('writes the sync snapshot in one batch without clearing unrelated columns', async () => {
        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('fields=sheets')) return Promise.resolve({ status: 200, ok: true, json: async () => ({ sheets: [
                'Portfolio', 'ExchangeConfigs', 'History', 'SellRecords'
            ].map(title => ({ properties: { title } })) }) });
            return Promise.resolve({ status: 200, ok: true, json: async () => ({}) });
        });
        await googleSheetsService.writeSyncSnapshot('token', 'id', {
            Portfolio: [['RecordId'], ['synthetic']],
            ExchangeConfigs: [['ExchangeName']],
            History: [['Date']],
            SellRecords: [['RecordId']],
        });
        const writes = (globalThis.fetch as any).mock.calls.filter((call: any) => call[0].includes('values:batchUpdate'));
        expect(writes).toHaveLength(1);
        const payload = JSON.parse(writes[0][1].body);
        expect(payload.data.map((entry: any) => entry.range)).toEqual([
            "'Portfolio'!A1:O2", "'ExchangeConfigs'!A1:D1", "'History'!A1:D1", "'SellRecords'!A1:Q1",
        ]);
        expect(payload.valueInputOption).toBe('RAW');
        expect((globalThis.fetch as any).mock.calls.some((call: any) => call[0].includes(':clear'))).toBe(false);
    });

    it('pads a shrinking snapshot through the previous cloud row count and tolerates float rounding', async () => {
        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('fields=sheets')) return Promise.resolve({ status: 200, ok: true, json: async () => ({ sheets: [
                'Portfolio', 'ExchangeConfigs', 'History', 'SellRecords'
            ].map(title => ({ properties: { title } })) }) });
            if (url.includes('/values/Portfolio!')) return Promise.resolve({ status: 200, ok: true, json: async () => ({ values: [['RecordId'], ['one'], ['stale'], ['stale']] }) });
            return Promise.resolve({ status: 200, ok: true, json: async () => ({}) });
        });
        await googleSheetsService.writeSyncSnapshot('token', 'id', {
            Portfolio: [['RecordId'], ['one']], ExchangeConfigs: [['ExchangeName']],
            History: [['Date']], SellRecords: [['RecordId']],
        }, { Portfolio: [['RecordId'], ['one'], ['stale'], ['stale']], ExchangeConfigs: [], History: [], SellRecords: [] });
        const write = (globalThis.fetch as any).mock.calls.find((call: any) => call[0].includes('values:batchUpdate'));
        const portfolio = JSON.parse(write[1].body).data[0];
        expect(portfolio.range).toBe("'Portfolio'!A1:O4");
        expect(portfolio.values[2].every((cell: string) => cell === '')).toBe(true);
        expect(portfolio.values[3].every((cell: string) => cell === '')).toBe(true);

        const a = { Portfolio: [['RecordId', 'S', 'N', 'T', 'M', 'Q', 'C'], ['r1', '2330.TW', 'TSMC', 'stock', 'TW', 93, 1284.58064516129]], ExchangeConfigs: [], History: [], SellRecords: [] };
        const b = { Portfolio: [['RecordId', 'S', 'N', 'T', 'M', 'Q', 'C'], ['r1', '2330.TW', 'TSMC', 'stock', 'TW', 93, 1284.5806451613]], ExchangeConfigs: [], History: [], SellRecords: [] };
        expect(snapshotsEqualManaged(a, b)).toBe(true);
    });

    it('should use spreadsheetId from localStorage if valid', async () => {
        const mockSpreadsheetId = 'local-id-123';
        const mockAccessToken = 'token-123';
        localStorage.setItem('google_spreadsheet_id', mockSpreadsheetId);

        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ id: mockSpreadsheetId, trashed: false }),
        });

        const result = await googleSheetsService.findOrCreateSpreadsheet(mockAccessToken);

        expect(result).toBe(mockSpreadsheetId);
        expect(globalThis.fetch).toHaveBeenCalledWith(
            expect.stringContaining(`files/${mockSpreadsheetId}`),
            expect.objectContaining({
                headers: { Authorization: `Bearer ${mockAccessToken}` }
            })
        );
    });

    it('should search Drive if localStorage is empty', async () => {
        const mockSpreadsheetId = 'drive-id-456';
        const mockAccessToken = 'token-123';

        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                files: [{ id: mockSpreadsheetId, name: 'AssetsTracker_DB', modifiedTime: '2023-01-01T00:00:00Z' }]
            }),
        });

        const result = await googleSheetsService.findOrCreateSpreadsheet(mockAccessToken);

        expect(result).toBe(mockSpreadsheetId);
        expect(localStorage.getItem('google_spreadsheet_id')).toBe(mockSpreadsheetId);
    });

    it('should throw UNAUTHORIZED when API returns 401', async () => {
        (globalThis.fetch as any).mockResolvedValue({
            status: 401,
        });

        await expect(googleSheetsService.fetchPortfolio('token', 'id'))
            .rejects.toThrow('UNAUTHORIZED');
    });

    it('should return empty array when sheet does not exist', async () => {
        (globalThis.fetch as any).mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ sheets: [] }),
        });

        const result = await googleSheetsService.fetchPortfolio('token', 'id');
        expect(result).toEqual([]);
    });

    it('should update portfolio with correct data format', async () => {
        const mockAssets = [
            { recordId: 'r1', symbol: 'AAPL', name: 'Apple', type: 'stock', market: 'US', quantity: 10, cost: 150, lastUpdated: 123456, source: 'manual' }
        ];

        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('batchUpdate')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            if (url.includes('values')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            return Promise.resolve({ ok: true, json: async () => ({ sheets: [{ properties: { title: 'Portfolio' } }] }) });
        });

        await googleSheetsService.updatePortfolio('token', 'id', mockAssets);

        expect(globalThis.fetch).toHaveBeenCalledWith(
            expect.stringContaining('values/Portfolio'),
            expect.objectContaining({
                method: 'PUT',
                headers: expect.objectContaining({
                    Authorization: 'Bearer token'
                }),
                body: expect.stringContaining('RecordId')
            })
        );
    });

    it('should update exchange configs correctly', async () => {
        const mockConfigs = [
            { exchangeName: 'pionex', apiKey: 'key1', apiSecret: 'secret1', lastSynced: 123456 }
        ];

        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('batchUpdate')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            if (url.includes('values')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            return Promise.resolve({ ok: true, json: async () => ({ sheets: [{ properties: { title: 'ExchangeConfigs' } }] }) });
        });

        await googleSheetsService.updateExchanges('token', 'id', mockConfigs);

        expect(globalThis.fetch).toHaveBeenCalledWith(
            expect.stringContaining('values/ExchangeConfigs'),
            expect.any(Object)
        );
    });

    it('should create new sheet if it does not exist', async () => {
        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('batchUpdate')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            return Promise.resolve({ ok: true, json: async () => ({ sheets: [] }) });
        });

        await googleSheetsService.ensureSheetExists('token', 'id', 'NewSheet');

        expect(globalThis.fetch).toHaveBeenCalledWith(
            expect.stringContaining('batchUpdate'),
            expect.objectContaining({
                method: 'POST',
                body: expect.stringContaining('addSheet')
            })
        );
    });

    it('should clear sheet data correctly', async () => {
        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('fields=sheets')) {
                return Promise.resolve({ ok: true, status: 200, json: async () => ({ sheets: [{ properties: { title: 'Portfolio' } }] }) });
            }
            return Promise.resolve({ ok: true, json: async () => ({}), status: 200 });
        });

        await googleSheetsService.clearSheet('token', 'id');

        // Check that the clear operation was called
        const putCall = (globalThis.fetch as any).mock.calls.find((call: any) =>
            call[1]?.method === 'POST' && call[0].includes(':clear')
        );
        expect(putCall).toBeDefined();
    });

    it('should fetch spreadsheet metadata only once when clearing multiple existing sheets', async () => {
        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('fields=sheets')) {
                return Promise.resolve({
                    ok: true,
                    status: 200,
                    json: async () => ({
                        sheets: [
                            { properties: { title: 'Portfolio' } },
                            { properties: { title: 'ExchangeConfigs' } },
                            { properties: { title: 'History' } },
                            { properties: { title: 'SellRecords' } },
                        ],
                    }),
                });
            }
            return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
        });

        await googleSheetsService.clearSheet('token', 'id');

        const metaCalls = (globalThis.fetch as any).mock.calls.filter((call: any) =>
            call[0]?.includes('fields=sheets')
        );
        const clearCalls = (globalThis.fetch as any).mock.calls.filter((call: any) =>
            call[1]?.method === 'POST' && call[0]?.includes(':clear')
        );
        expect(metaCalls).toHaveLength(1);
        expect(clearCalls).toHaveLength(4);
    });

    it('should include purchaseDate as 10th column with PurchaseDate header and DateReadable as 11th', async () => {
        const ts = 1700000000000;
        const mockAssets = [{
            recordId: 'r1', symbol: 'AAPL', name: 'Apple', type: 'stock', market: 'US',
            quantity: 10, cost: 150, lastUpdated: 123456, source: 'manual', purchaseDate: ts
        }];

        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('batchUpdate')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            if (url.includes('values')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            return Promise.resolve({ ok: true, json: async () => ({ sheets: [{ properties: { title: 'Portfolio' } }] }) });
        });

        await googleSheetsService.updatePortfolio('token', 'id', mockAssets);

        const valuesCall = (globalThis.fetch as any).mock.calls.find((call: any) =>
            call[0]?.includes('/values/Portfolio') && call[1]?.method === 'PUT'
        );
        expect(valuesCall).toBeDefined();
        const body = JSON.parse(valuesCall[1].body);
        expect(body.values[0][9]).toBe('PurchaseDate');
        expect(body.values[1][9]).toBe(ts);
        // K col header must be DateReadable (NOT PurchaseDateReadable — avoids parser collision)
        expect(body.values[0][10]).toBe('DateReadable');
        // K col value must be YYYY-MM-DD format string
        expect(body.values[1][10]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('should serialize undefined purchaseDate as empty string, DateReadable also empty', async () => {
        const mockAssets = [{
            recordId: 'r1', symbol: 'AAPL', name: 'Apple', type: 'stock', market: 'US',
            quantity: 10, cost: 150, lastUpdated: 123456, source: 'manual'
        }];

        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('batchUpdate')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            if (url.includes('values')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            return Promise.resolve({ ok: true, json: async () => ({ sheets: [{ properties: { title: 'Portfolio' } }] }) });
        });

        await googleSheetsService.updatePortfolio('token', 'id', mockAssets);

        const valuesCall = (globalThis.fetch as any).mock.calls.find((call: any) =>
            call[0]?.includes('/values/Portfolio') && call[1]?.method === 'PUT'
        );
        const body = JSON.parse(valuesCall[1].body);
        expect(body.values[1][9]).toBe('');
        expect(body.values[1][10]).toBe('');
    });

    it('should use column J in portfolio sheet range', async () => {
        const mockAssets = [{
            recordId: 'r1', symbol: 'AAPL', name: 'Apple', type: 'stock', market: 'US',
            quantity: 10, cost: 150, lastUpdated: 123456, source: 'manual'
        }];

        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('batchUpdate')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            return Promise.resolve({ ok: true, json: async () => ({ sheets: [{ properties: { title: 'Portfolio' } }] }) });
        });

        await googleSheetsService.updatePortfolio('token', 'id', mockAssets);

        const valuesCall = (globalThis.fetch as any).mock.calls.find((call: any) =>
            call[0]?.includes('/values/Portfolio') && call[1]?.method === 'PUT'
        );
        expect(valuesCall[0]).toMatch(/K\d+/);
    });

    it('should include SellDateReadable and PurchaseDateSnapshotReadable cols in SellRecords', async () => {
        const ts = 1700000000000;
        const mockSellRecords = [{
            recordId: 'sr1', symbol: 'AAPL', name: 'Apple', market: 'US',
            soldQuantity: 5, avgCostAtSale: 150, sellPrice: 200,
            sellDate: ts, purchaseDateSnapshot: ts - 86400000 * 30,
            holdingDays: 30, exchangeRateAtSale: 32,
            realizedGain: 250, realizedGainTWD: 8000, fees: 10
        }];

        (globalThis.fetch as any).mockImplementation((url: string) => {
            if (url.includes('batchUpdate')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            if (url.includes('values')) {
                return Promise.resolve({ ok: true, json: async () => ({}) });
            }
            return Promise.resolve({ ok: true, json: async () => ({ sheets: [{ properties: { title: 'SellRecords' } }] }) });
        });

        await googleSheetsService.updateSellRecords('token', 'id', mockSellRecords);

        const valuesCall = (globalThis.fetch as any).mock.calls.find((call: any) =>
            call[0]?.includes('/values/SellRecords') && call[1]?.method === 'PUT'
        );
        expect(valuesCall).toBeDefined();
        const body = JSON.parse(valuesCall[1].body);
        expect(body.values[0][14]).toBe('SellDateReadable');
        expect(body.values[0][15]).toBe('PurchaseDateSnapshotReadable');
        expect(body.values[1][14]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(body.values[1][15]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(valuesCall[0]).toMatch(/P\d+/);
    });

    it('should create new spreadsheet when none found in Drive', async () => {
        (globalThis.fetch as any).mockImplementation((url: string, options: any) => {
            if (url.includes('files?q=')) {
                return Promise.resolve({ ok: true, status: 200, json: async () => ({ files: [] }) });
            }
            if (url.includes('create') || options?.method === 'POST') {
                return Promise.resolve({ ok: true, status: 200, json: async () => ({ spreadsheetId: 'new-id-789' }) });
            }
            return Promise.resolve({ ok: true, status: 200, json: async () => ({ sheets: [] }) });
        });

        const result = await googleSheetsService.findOrCreateSpreadsheet('token');

        expect(result).toBe('new-id-789');
        expect(localStorage.getItem('google_spreadsheet_id')).toBe('new-id-789');
    });
});
