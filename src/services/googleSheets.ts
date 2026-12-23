const SHEET_NAME = 'Portfolio';
const CONFIG_SHEET_NAME = 'ExchangeConfigs';
const HISTORY_SHEET_NAME = 'History';
const SELL_RECORDS_SHEET_NAME = 'SellRecords';

export interface GoogleSheetAsset {
    recordId: string;
    symbol: string;
    name: string;
    type: string;
    market: string;
    quantity: string;
    cost: string;
    lastUpdated: string;
}

export const MANAGED_SHEET_WIDTHS: Record<string, number> = {
    [SHEET_NAME]: 15,
    [CONFIG_SHEET_NAME]: 4,
    [HISTORY_SHEET_NAME]: 4,
    [SELL_RECORDS_SHEET_NAME]: 17,
};

const NUMERIC_TEXT_RE = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;

function deepEqualTolerant(a: unknown, b: unknown): boolean {
    if (typeof a === 'number' && typeof b === 'number') {
        if (!Number.isFinite(a) || !Number.isFinite(b)) return Object.is(a, b);
        return Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 1e-9);
    }
    if (a === b) return true;
    if (Array.isArray(a) && Array.isArray(b)) {
        if (a.length !== b.length) return false;
        return a.every((item, idx) => deepEqualTolerant(item, b[idx]));
    }
    if (a && b && typeof a === 'object' && typeof b === 'object') {
        const oa = a as Record<string, unknown>;
        const ob = b as Record<string, unknown>;
        const keys = new Set([...Object.keys(oa), ...Object.keys(ob)]);
        for (const key of keys) {
            if (oa[key] === undefined && ob[key] === undefined) continue;
            if (!deepEqualTolerant(oa[key], ob[key])) return false;
        }
        return true;
    }
    return false;
}

export function cellsEqualTolerant(a: unknown, b: unknown, isJsonColumn = false): boolean {
    const emptyA = a === '' || a === null || a === undefined;
    const emptyB = b === '' || b === null || b === undefined;
    if (emptyA && emptyB) return true;
    if (emptyA || emptyB) return false;

    if (isJsonColumn) {
        const sa = String(a).trim();
        const sb = String(b).trim();
        if (sa === sb) return true;
        try {
            return deepEqualTolerant(JSON.parse(sa), JSON.parse(sb));
        } catch {
            return false;
        }
    }

    const sa = typeof a === 'number' ? null : String(a).trim();
    const sb = typeof b === 'number' ? null : String(b).trim();
    const numA = typeof a === 'number' ? a : (sa !== null && NUMERIC_TEXT_RE.test(sa) ? Number(sa) : NaN);
    const numB = typeof b === 'number' ? b : (sb !== null && NUMERIC_TEXT_RE.test(sb) ? Number(sb) : NaN);
    if (Number.isFinite(numA) && Number.isFinite(numB)) {
        return Math.abs(numA - numB) <= Math.max(1e-6, Math.abs(numB) * 1e-9);
    }

    return String(a) === String(b);
}

export function snapshotsEqualManaged(
    remote: Record<string, any[][]>,
    expected: Record<string, any[][]>,
): boolean {
    return Object.entries(expected).every(([name, rows]) => {
        const width = MANAGED_SHEET_WIDTHS[name];
        if (!width) return true;
        const actual = (remote[name] || []).map(row => Array.from({ length: width }, (_, i) => row[i] ?? ''));
        const wanted = rows.map(row => Array.from({ length: width }, (_, i) => row[i] ?? ''));
        while (actual.length > wanted.length && actual[actual.length - 1]?.every((v: any) => v === '' || v === null || v === undefined)) {
            actual.pop();
        }
        if (actual.length !== wanted.length) return false;
        for (let r = 0; r < wanted.length; r++) {
            for (let c = 0; c < width; c++) {
                const isJsonCol = name === SELL_RECORDS_SHEET_NAME && r > 0 && c === 16;
                if (!cellsEqualTolerant(actual[r][c], wanted[r][c], isJsonCol)) {
                    return false;
                }
            }
        }
        return true;
    });
}

export const googleSheetsService = {
    async getSyncSnapshot(accessToken: string, spreadsheetId: string) {
        const titles = await this.getExistingSheetTitles(accessToken, spreadsheetId);
        const names = [SHEET_NAME, CONFIG_SHEET_NAME, HISTORY_SHEET_NAME, SELL_RECORDS_SHEET_NAME];
        const values = await Promise.all(names.map(name =>
            this.fetchSheetValues(accessToken, spreadsheetId, name, titles)
        ));
        return Object.fromEntries(names.map((name, index) => [name, values[index]]));
    },

    async writeSyncSnapshot(
        accessToken: string,
        spreadsheetId: string,
        snapshot: Record<string, any[][]>,
        previous?: Record<string, any[][]>,
    ) {
        const titles = await this.ensureSheetsExist(accessToken, spreadsheetId,
            [SHEET_NAME, CONFIG_SHEET_NAME, HISTORY_SHEET_NAME, SELL_RECORDS_SHEET_NAME]);
        if (previous) {
            const current = await this.getSyncSnapshot(accessToken, spreadsheetId);
            if (!snapshotsEqualManaged(current, previous)) {
                throw new Error('SYNC_CONFLICT: 雲端資料在寫入前發生變更');
            }
        }
        const requests = Object.entries(snapshot).map(([name, rows]) => {
            const width = MANAGED_SHEET_WIDTHS[name];
            const rowCount = Math.max(1, rows.length, previous?.[name]?.length || 0);
            const values = Array.from({ length: rowCount }, (_, rowIndex) =>
                Array.from({ length: width }, (_, colIndex) => rows[rowIndex]?.[colIndex] ?? '')
            );
            return {
                range: `'${name}'!A1:${this.columnName(width)}${rowCount}`,
                majorDimension: 'ROWS',
                values,
            };
        });
        if (!titles.size) throw new Error('Unable to prepare sync sheets');
        const response = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ valueInputOption: 'RAW', data: requests }),
        });
        if (response.status === 401) throw new Error('UNAUTHORIZED');
        if (!response.ok) throw new Error('Cloud sync write failed');
        return response.json();
    },

    columnName(column: number) {
        let result = '';
        while (column > 0) {
            column--;
            result = String.fromCharCode(65 + column % 26) + result;
            column = Math.floor(column / 26);
        }
        return result;
    },

    async getExistingSheetTitles(accessToken: string, spreadsheetId: string): Promise<Set<string>> {
        const metaRes = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets(properties(title))`, {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        if (metaRes.status === 401) throw new Error("UNAUTHORIZED");
        if (!metaRes.ok) throw new Error('Unable to read cloud sheet metadata');
        const metaData = await metaRes.json();
        const titles = new Set<string>();
        for (const s of metaData.sheets || []) {
            if (s?.properties?.title) {
                titles.add(s.properties.title);
            }
        }
        return titles;
    },

    async fetchPortfolio(accessToken: string, spreadsheetId: string, existingSheets?: Set<string>) {
        return this.fetchSheetValues(accessToken, spreadsheetId, SHEET_NAME, existingSheets);
    },

    async fetchExchanges(accessToken: string, spreadsheetId: string, existingSheets?: Set<string>) {
        return this.fetchSheetValues(accessToken, spreadsheetId, CONFIG_SHEET_NAME, existingSheets);
    },

    async fetchHistory(accessToken: string, spreadsheetId: string, existingSheets?: Set<string>) {
        return this.fetchSheetValues(accessToken, spreadsheetId, HISTORY_SHEET_NAME, existingSheets);
    },

    async fetchSellRecords(accessToken: string, spreadsheetId: string, existingSheets?: Set<string>) {
        return this.fetchSheetValues(accessToken, spreadsheetId, SELL_RECORDS_SHEET_NAME, existingSheets);
    },

    async fetchSheetValues(accessToken: string, spreadsheetId: string, sheetName: string, existingSheets?: Set<string>) {
        try {
            // Check if sheet exists
            const titles = existingSheets ?? await this.getExistingSheetTitles(accessToken, spreadsheetId);
            if (!titles.has(sheetName)) return [];

            const response = await fetch(
                `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${sheetName}!A1:Z10000?valueRenderOption=UNFORMATTED_VALUE`,
                {
                    headers: { Authorization: `Bearer ${accessToken}` },
                }
            );

            if (response.status === 401) {
                throw new Error("UNAUTHORIZED");
            }

            const data = await response.json();
            if (!response.ok) throw new Error(`Unable to read cloud sheet ${sheetName}`);
            // console.log(`[Sync] Fetched ${data.values?.length || 0} rows from sheet: "${sheetName}" in Spreadsheet: https://docs.google.com/spreadsheets/d/${spreadsheetId}`); // Removed specific log
            return data.values || [];
        } catch (e) {
            console.error(`Fetch ${sheetName} failed:`, e);
            throw e;
        }
    },

    async updatePortfolio(accessToken: string, spreadsheetId: string, assets: any[], existingSheets?: Set<string>) {
        await this.ensureSheetExists(accessToken, spreadsheetId, SHEET_NAME, existingSheets);
        const values = assets.map(asset => [
            asset.recordId,
            asset.symbol,
            asset.name,
            asset.type,
            asset.market,
            asset.quantity,
            asset.cost,
            asset.lastUpdated,
            asset.source,
            asset.purchaseDate ?? '',
            asset.purchaseDate ? new Date(asset.purchaseDate).toLocaleDateString('sv') : ''
        ]);

        const body = {
            values: [
                ['RecordId', 'Symbol', 'Name', 'Type', 'Market', 'Quantity', 'Cost', 'LastUpdated', 'Source', 'PurchaseDate', 'DateReadable'],
                ...values
            ]
        };

        return this.updateSheetValues(accessToken, spreadsheetId, SHEET_NAME, body, assets.length + 1, 'K');
    },

    async updateExchanges(accessToken: string, spreadsheetId: string, configs: any[], existingSheets?: Set<string>) {
        await this.ensureSheetExists(accessToken, spreadsheetId, CONFIG_SHEET_NAME, existingSheets);
        const values = configs.map(config => [
            config.exchangeName,
            config.apiKey,
            config.apiSecret,
            config.lastSynced || ''
        ]);

        const body = {
            values: [
                ['ExchangeName', 'ApiKey', 'ApiSecret', 'LastSynced'],
                ...values
            ]
        };

        return this.updateSheetValues(accessToken, spreadsheetId, CONFIG_SHEET_NAME, body, configs.length + 1, 'D');
    },

    async updateHistory(accessToken: string, spreadsheetId: string, history: any[], existingSheets?: Set<string>) {
        await this.ensureSheetExists(accessToken, spreadsheetId, HISTORY_SHEET_NAME, existingSheets);
        const values = history.map(record => [
            record.date,
            record.totalValue,
            record.currency,
            record.note || ''
        ]);

        const body = {
            values: [
                ['Date', 'TotalValue', 'Currency', 'Note'],
                ...values
            ]
        };

        return this.updateSheetValues(accessToken, spreadsheetId, HISTORY_SHEET_NAME, body, history.length + 1, 'D');
    },

    async updateSellRecords(accessToken: string, spreadsheetId: string, sellRecords: any[], existingSheets?: Set<string>) {
        await this.ensureSheetExists(accessToken, spreadsheetId, SELL_RECORDS_SHEET_NAME, existingSheets);
        const values = sellRecords.map(r => [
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
            r.purchaseDateSnapshot ? new Date(r.purchaseDateSnapshot).toLocaleDateString('sv') : ''
        ]);

        const body = {
            values: [
                ['RecordId', 'Symbol', 'Name', 'Market', 'SoldQuantity', 'AvgCostAtSale', 'SellPrice', 'SellDate',
                    'PurchaseDateSnapshot', 'HoldingDays', 'ExchangeRateAtSale', 'RealizedGain', 'RealizedGainTWD', 'Fees',
                    'SellDateReadable', 'PurchaseDateSnapshotReadable'],
                ...values
            ]
        };

        return this.updateSheetValues(accessToken, spreadsheetId, SELL_RECORDS_SHEET_NAME, body, sellRecords.length + 1, 'P');
    },

    async updateSheetValues(accessToken: string, spreadsheetId: string, sheetName: string, body: any, rowCount: number, lastCol: string) {
        const response = await fetch(
            `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${sheetName}!A1:${lastCol}${rowCount}?valueInputOption=USER_ENTERED`,
            {
                method: 'PUT',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(body),
            }
        );

        if (response.status === 401) {
            throw new Error("UNAUTHORIZED");
        }

        return response.json();
    },

    async ensureSheetsExist(accessToken: string, spreadsheetId: string, sheetNames: string[], existingSheets?: Set<string>): Promise<Set<string>> {
        const titles = existingSheets ? new Set(existingSheets) : await this.getExistingSheetTitles(accessToken, spreadsheetId);
        const missing = sheetNames.filter(name => !titles.has(name));
        if (missing.length > 0) {
            const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    requests: missing.map(title => ({ addSheet: { properties: { title } } }))
                })
            });
            if (res.status === 401) throw new Error("UNAUTHORIZED");
            for (const title of missing) {
                titles.add(title);
            }
        }
        return titles;
    },

    async ensureSheetExists(accessToken: string, spreadsheetId: string, sheetName: string, existingSheets?: Set<string>) {
        if (existingSheets?.has(sheetName)) return;
        const titles = await this.ensureSheetsExist(accessToken, spreadsheetId, [sheetName], existingSheets);
        if (existingSheets && titles.has(sheetName)) {
            existingSheets.add(sheetName);
        }
    },

    async clearSheet(accessToken: string, spreadsheetId: string, existingSheets?: Set<string>) {
        const titles = existingSheets ?? await this.getExistingSheetTitles(accessToken, spreadsheetId);
        const targets = [SHEET_NAME, CONFIG_SHEET_NAME, HISTORY_SHEET_NAME, SELL_RECORDS_SHEET_NAME].filter(name => titles.has(name));
        await Promise.all(targets.map(async (name) => {
            const response = await fetch(
                `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values/${name}!A1:Z2000:clear`,
                {
                    method: 'POST',
                    headers: { Authorization: `Bearer ${accessToken}` },
                }
            );

            if (response.status === 401) {
                throw new Error("UNAUTHORIZED");
            }
        }));
    },

    async findOrCreateSpreadsheet(accessToken: string) {
        // 1. Check local storage first
        let spreadsheetId = localStorage.getItem('google_spreadsheet_id');
        if (spreadsheetId) {
            try {
                // Verify the file exists and is not trashed
                const checkRes = await fetch(`https://www.googleapis.com/drive/v3/files/${spreadsheetId}?fields=id,trashed`, {
                    headers: { Authorization: `Bearer ${accessToken}` }
                });
                if (checkRes.status === 401) throw new Error("UNAUTHORIZED");
                if (checkRes.ok) {
                    const checkData = await checkRes.json();
                    if (!checkData.trashed) {
                        console.log(`[Sync] Using valid spreadsheet from localStorage: https://docs.google.com/spreadsheets/d/${spreadsheetId}`);
                        return spreadsheetId;
                    } else {
                        console.warn("[Sync] Cached spreadsheet is in trash. Searching for a non-trashed one...");
                    }
                } else {
                    console.warn("[Sync] Cached spreadsheet ID is invalid or unreachable. Searching again...");
                }
            } catch (e) {
                console.error("[Sync] Failed to verify cached spreadsheet:", e);
            }
            // If we reach here, the cached ID is invalid or trashed
            localStorage.removeItem('google_spreadsheet_id');
            spreadsheetId = null;
        }

        // 2. Search Drive for existing "AssetsTracker_DB"
        try {
            // Chaneged from '=' to 'contains' to be more robust
            const query = encodeURIComponent("name contains 'AssetsTracker_DB' and mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false");
            const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name,modifiedTime)`, {
                headers: { Authorization: `Bearer ${accessToken}` }
            });

            if (!searchRes.ok) {
                if (searchRes.status === 401) throw new Error("UNAUTHORIZED");
                const errText = await searchRes.text();
                console.error("[Sync] Drive search failed:", searchRes.status, errText);
                throw new Error("Drive API Error: Please ensure Google Drive API is enabled in your Google Cloud Console.");
            }

            const searchData = await searchRes.json();
            console.log("[Sync] Raw Drive search result:", searchData);

            if (searchData.files && searchData.files.length > 0) {
                console.log(`[Sync] Found ${searchData.files.length} matching spreadsheets:`, searchData.files.map((f: any) => `${f.name} (${f.id}) - Modified: ${f.modifiedTime}`));

                // Sort by modifiedTime (newest first) to find the active one
                const sortedFiles = searchData.files.sort((a: any, b: any) =>
                    new Date(b.modifiedTime).getTime() - new Date(a.modifiedTime).getTime()
                );

                spreadsheetId = sortedFiles[0].id;
                console.log("[Sync] Using the most recently modified spreadsheet:", spreadsheetId);
                localStorage.setItem('google_spreadsheet_id', spreadsheetId!);
                return spreadsheetId;
            } else {
                console.log("[Sync] No matching spreadsheets found with query:", decodeURIComponent(query));
            }
        } catch (e) {
            console.error("Failed to search Drive:", e);
            throw e; // Re-throw to propagate the error
        }

        // 3. Create new if not found
        const response = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                properties: { title: 'AssetsTracker_DB' },
                sheets: [{ properties: { title: SHEET_NAME } }]
            }),
        });

        if (response.status === 401) {
            throw new Error("UNAUTHORIZED");
        }

        const data = await response.json();
        spreadsheetId = data.spreadsheetId;
        if (spreadsheetId) {
            localStorage.setItem('google_spreadsheet_id', spreadsheetId);
        }
        return spreadsheetId;
    }
};
