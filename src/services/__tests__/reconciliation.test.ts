import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type Asset } from '../../db/database';
import {
    applyReconciliation,
    isLotEligibleOnSellDate,
    previewReconciliation,
    previewStoredReconciliation,
    ReconciliationError,
    type ReconciliationInput,
} from '../reconciliation';

const makeAsset = (
    id: number,
    quantity: number,
    cost: number,
    extra: Partial<Asset> = {},
): Asset => ({
    id,
    recordId: `asset-${id}`,
    symbol: '2330.TW',
    name: 'Synthetic Semi',
    type: 'stock',
    market: 'TW',
    quantity,
    cost,
    lastUpdated: 1,
    source: 'manual',
    buyKind: 'dca',
    currency: 'TWD',
    accountId: 'main',
    purchaseDate: new Date(2024, 5, 26).getTime() + id * 86400000,
    ...extra,
});

const makeInput = (overrides: Partial<ReconciliationInput> = {}): ReconciliationInput => ({
    accountId: 'main',
    currency: 'TWD',
    reference: 'sale-1',
    mode: 'deduct',
    sellDate: new Date(2026, 10, 23).getTime(),
    soldQuantity: 3,
    sellPrice: 1400,
    fees: 10,
    tax: 20,
    confirmedBasis: 3000,
    allocations: [{ assetId: 1, quantity: 3 }],
    ...overrides,
});

/**
 * Builds 29 synthetic TW DCA lots:
 * - 28 lots before 2026-11-23 totaling 103 shares and exact cost 132,311
 * - 1 lot on 2026-11-25 of 2 shares and cost 4,208 (excluded on 2026-11-23 sell)
 * Combined after selling 10 shares (broker confirmed basis 12,845; remaining 119,466):
 *   93 + 2 = 95 shares, 119,466 + 4,208 = 123,674 total cost
 */
function buildSynthetic29DcaLots(): Asset[] {
    const qtyPattern = [
        8, 8, 8, 8, 8, 9, 8, // 57
        6, 6, 2, 2, 2, 2, 2, 2, 2, 2, // 28
        2, 2, 2, 2, 2, 1, 1, 2, 1, 1, 2, // 18 -> total 103
    ];
    const targetPreSaleBasis = 132311;
    const baseCost = Math.floor(targetPreSaleBasis / 103); // 1284
    const remainder = targetPreSaleBasis - baseCost * 103; // 59

    const lots: Asset[] = qtyPattern.map((qty, idx) => {
        const lotNumber = idx + 1;
        const purchaseDate = new Date(2024, 5 + idx, 25).getTime();
        // Give the first lot slightly different cost so proportional scaling is non-trivial
        const cost = idx === 0
            ? baseCost + remainder / qty
            : baseCost;
        return makeAsset(lotNumber, qty, cost, {
            recordId: `syn-lot-${lotNumber}`,
            purchaseDate,
            buyKind: 'dca',
        });
    });

    // Post-sale lot on 2026-11-25 (2 shares, total 4,208)
    lots.push(
        makeAsset(29, 2, 2104, {
            recordId: 'syn-lot-29',
            purchaseDate: new Date(2026, 10, 25).getTime(),
            buyKind: 'dca',
        }),
    );

    return lots;
}

describe('cross-lot reconciliation (Scheme 2 — keep lots unmerged)', () => {
    beforeEach(async () => {
        await db.delete();
        await db.open();
    });

    afterEach(async () => {
        await db.delete();
    });

    it('28-lot synthetic TW DCA (pro-rata + proportional) keeps surviving lots unmerged with original purchaseDates', async () => {
        const lots = buildSynthetic29DcaLots();
        await db.assets.bulkAdd(lots);

        const preSaleLots = lots.slice(0, 28);
        const preSaleTotalQty = preSaleLots.reduce((s, l) => s + l.quantity, 0);
        const preSaleTotalBasis = preSaleLots.reduce((s, l) => s + l.quantity * l.cost, 0);
        expect(preSaleTotalQty).toBe(103);
        expect(preSaleTotalBasis).toBeCloseTo(132311, 6);

        const req = makeInput({
            reference: 'syn-2026-11-23-sale',
            sellDate: new Date(2026, 10, 23).getTime(),
            soldQuantity: 10,
            sellPrice: 1450,
            fees: 20,
            tax: 43,
            confirmedBasis: 12845,
            remainingBasis: 119466,
            dcaSoldQuantity: 10,
            dcaAllocationMethod: 'pro-rata',
            dcaCostBasisMode: 'proportional',
            allocations: preSaleLots.map((l) => ({ assetId: l.id!, quantity: 0, buyKind: 'dca' })),
        });

        const preview = await previewStoredReconciliation(req);
        expect(preview.preSaleQuantity).toBe(103);
        expect(preview.remainingQuantity).toBe(93);
        expect(preview.remainingBasis).toBeCloseTo(119466, 6);
        expect(preview.basisDifference).toBeCloseTo(12845 - (10 * 132311) / 103, 4);

        const sellRecord = await applyReconciliation(req, preview.fingerprint);
        expect(sellRecord.reconciliation?.allocations).toHaveLength(28);
        expect(sellRecord.purchaseDateSnapshot).toBe(preSaleLots[0].purchaseDate);
        expect(sellRecord.holdingDays).toBeGreaterThan(0);

        const allAfter = await db.assets.toArray();
        const postSaleLot = allAfter.find((a) => a.id === 29);
        const survivingPreSale = allAfter.filter((a) => a.id !== 29);

        expect(postSaleLot?.quantity).toBe(2);
        expect(postSaleLot?.cost).toBe(2104);
        // Every surviving pre-sale lot keeps its original purchaseDate and unmerged recordId
        expect(survivingPreSale.length).toBeGreaterThan(20);
        for (const lot of survivingPreSale) {
            const orig = preSaleLots.find((o) => o.id === lot.id)!;
            expect(lot.purchaseDate).toBe(orig.purchaseDate);
            expect(lot.recordId).toBe(orig.recordId);
            expect(lot.buyKind).toBe('dca');
        }

        const totalQtyAfter = allAfter.reduce((s, a) => s + a.quantity, 0);
        const totalCostAfter = allAfter.reduce((s, a) => s + a.quantity * a.cost, 0);
        expect(totalQtyAfter).toBe(95);
        expect(totalCostAfter).toBeCloseTo(123674, 4);
        const preSaleRemainingCost = survivingPreSale.reduce((s, a) => s + a.quantity * a.cost, 0);
        expect(preSaleRemainingCost).toBeCloseTo(119466, 4);
    });

    it('28-lot synthetic TW DCA (pro-rata + weighted-average) sets uniform remaining avg while keeping purchaseDates', async () => {
        const lots = buildSynthetic29DcaLots();
        await db.assets.bulkAdd(lots);
        const preSaleLots = lots.slice(0, 28);

        const req = makeInput({
            reference: 'syn-wa-sale',
            sellDate: new Date(2026, 10, 23).getTime(),
            soldQuantity: 10,
            sellPrice: 1450,
            confirmedBasis: 12845,
            remainingBasis: 119466,
            dcaSoldQuantity: 10,
            dcaAllocationMethod: 'pro-rata',
            dcaCostBasisMode: 'weighted-average',
            allocations: preSaleLots.map((l) => ({ assetId: l.id!, quantity: 0, buyKind: 'dca' })),
        });

        const preview = await previewStoredReconciliation(req);
        await applyReconciliation(req, preview.fingerprint);

        const surviving = (await db.assets.toArray()).filter((a) => a.id !== 29);
        const expectedAvg = 119466 / 93;
        expect(surviving.reduce((s, a) => s + a.quantity, 0)).toBe(93);
        expect(surviving.reduce((s, a) => s + a.quantity * a.cost, 0)).toBeCloseTo(119466, 4);
        for (const lot of surviving) {
            const orig = preSaleLots.find((o) => o.id === lot.id)!;
            expect(lot.purchaseDate).toBe(orig.purchaseDate);
            expect(lot.cost).toBeCloseTo(expectedAvg, 6);
        }
    });

    it('28-lot synthetic TW DCA (fifo + proportional) deletes exhausted earliest lots and keeps remaining purchaseDates', async () => {
        const lots = buildSynthetic29DcaLots();
        await db.assets.bulkAdd(lots);
        const preSaleLots = lots.slice(0, 28);

        const req = makeInput({
            reference: 'syn-fifo-sale',
            sellDate: new Date(2026, 10, 23).getTime(),
            soldQuantity: 10,
            sellPrice: 1450,
            confirmedBasis: 12845,
            remainingBasis: 119466,
            dcaSoldQuantity: 10,
            dcaAllocationMethod: 'fifo',
            dcaCostBasisMode: 'proportional',
            allocations: preSaleLots.map((l) => ({ assetId: l.id!, quantity: 0, buyKind: 'dca' })),
        });

        const preview = await previewStoredReconciliation(req);
        await applyReconciliation(req, preview.fingerprint);

        const allAfter = await db.assets.toArray();
        expect(allAfter.find((a) => a.id === 1)).toBeUndefined(); // 8 shares exhausted
        expect(allAfter.find((a) => a.id === 2)?.quantity).toBe(6); // 8 - 2 = 6
        const survivingPreSale = allAfter.filter((a) => a.id !== 29);
        expect(survivingPreSale).toHaveLength(27);
        expect(survivingPreSale.reduce((s, a) => s + a.quantity, 0)).toBe(93);
        expect(survivingPreSale.reduce((s, a) => s + a.quantity * a.cost, 0)).toBeCloseTo(119466, 4);
    });

    it('default remainingBasis respects broker confirmedBasis when omitted', () => {
        const res = previewReconciliation(
            [makeAsset(1, 5, 100), makeAsset(2, 5, 120)],
            makeInput({
                soldQuantity: 2,
                confirmedBasis: 250,
                remainingBasis: undefined,
                dcaSoldQuantity: 2,
                allocations: [{ assetId: 1, quantity: 0 }, { assetId: 2, quantity: 0 }],
            }),
        );
        // preSaleBasis = 1100; confirmedBasis = 250 => remaining = 850 (not 880!)
        expect(res.estimatedBasis).toBeCloseTo(220, 6);
        expect(res.basisDifference).toBeCloseTo(30, 6);
        expect(res.remainingBasis).toBeCloseTo(850, 6);
    });

    it('default remainingBasis preserves untouched DCA basis on pure manual sale with omitted remainingBasis', () => {
        const manualLot = makeAsset(1, 5, 100, { buyKind: 'manual' });
        const dcaLot = makeAsset(2, 5, 120, { buyKind: 'dca', recordId: 'dca-untouched' });
        const res = previewReconciliation(
            [manualLot, dcaLot],
            makeInput({
                soldQuantity: 2,
                confirmedBasis: 230, // differs from manual book cost 200
                remainingBasis: undefined,
                dcaSoldQuantity: 0,
                allocations: [
                    { assetId: 1, quantity: 2, buyKind: 'manual' },
                    { assetId: 2, quantity: 0, buyKind: 'dca' },
                ],
            }),
        );
        // manual remaining (3*100=300) + untouched DCA (5*120=600) = 900
        expect(res.remainingBasis).toBeCloseTo(900, 6);
        expect(res.allocations.find((a) => a.assetId === 2)?.newCost).toBe(120);
        expect(res.allocations.find((a) => a.assetId === 2)?.newQuantity).toBe(5);
    });

    it('supports US/Crypto fractional shares and computes realizedGainTWD', async () => {
        const nvdaLot = makeAsset(1, 36.41589, 126.76, {
            recordId: 'us-lot-1',
            symbol: 'NVDA',
            name: 'NVIDIA',
            market: 'US',
            currency: 'USD',
            accountId: 'cathay-us',
            buyKind: 'dca',
            purchaseDate: new Date(2024, 8, 25).getTime(),
        });
        await db.assets.add(nvdaLot);

        const req = makeInput({
            reference: 'us-frac-1',
            accountId: 'cathay-us',
            currency: 'USD',
            soldQuantity: 10.41589,
            sellPrice: 180,
            fees: 6.88,
            tax: 0,
            confirmedBasis: 10.41589 * 126.76,
            exchangeRateAtSale: 31.915,
            dcaSoldQuantity: 10.41589,
            allocations: [{ assetId: 1, quantity: 0, buyKind: 'dca' }],
        });

        const pr = await previewStoredReconciliation(req);
        expect(pr.remainingQuantity).toBeCloseTo(26, 6);
        const expectedGainUSD = 10.41589 * 180 - 10.41589 * 126.76 - 6.88;
        expect(pr.gain).toBeCloseTo(expectedGainUSD, 4);
        expect(pr.realizedGainTWD).toBeCloseTo(expectedGainUSD * 31.915, 2);

        const saved = await applyReconciliation(req, pr.fingerprint);
        expect(saved.exchangeRateAtSale).toBe(31.915);
        expect(saved.realizedGainTWD).toBeCloseTo(expectedGainUSD * 31.915, 2);
        expect((await db.assets.get(1))?.quantity).toBeCloseTo(26, 6);
    });

    it('enforces mixed order confirmation and emits distinct errors for invalid remainingBasis', async () => {
        const manualLot = makeAsset(1, 5, 20, { buyKind: 'manual' });
        const dcaLot = makeAsset(2, 5, 30, { buyKind: 'dca', recordId: 'dca-2' });

        // Missing mixed confirmation
        expect(() =>
            previewReconciliation(
                [manualLot, dcaLot],
                makeInput({
                    soldQuantity: 4,
                    confirmedBasis: 100,
                    dcaSoldQuantity: 2,
                    allocations: [
                        { assetId: 1, quantity: 2, buyKind: 'manual' },
                        { assetId: 2, quantity: 0, buyKind: 'dca' },
                    ],
                }),
            ),
        ).toThrow(/混合一般買入與定期定額/);

        // DCA fully sold but remainingBasis doesn't match remaining manual cost (100)
        expect(() =>
            previewReconciliation(
                [manualLot, dcaLot],
                makeInput({
                    soldQuantity: 5,
                    confirmedBasis: 150,
                    remainingBasis: 120,
                    dcaSoldQuantity: 5,
                    allocations: [
                        { assetId: 1, quantity: 0, buyKind: 'manual' },
                        { assetId: 2, quantity: 0, buyKind: 'dca' },
                    ],
                }),
            ),
        ).toThrow(/定期定額已全數賣出/);

        // remainingBasis === manualRemainingBasis (60) while DCA shares still remain
        expect(() =>
            previewReconciliation(
                [manualLot, dcaLot],
                makeInput({
                    soldQuantity: 4,
                    confirmedBasis: 100,
                    remainingBasis: 60,
                    dcaSoldQuantity: 2,
                    mixedOrderConfirmed: true,
                    allocations: [
                        { assetId: 1, quantity: 2, buyKind: 'manual' },
                        { assetId: 2, quantity: 0, buyKind: 'dca' },
                    ],
                }),
            ),
        ).toThrow(/必須大於保留之一般買入成本/);

        // Valid mixed sale keeps manual cost untouched and updates DCA lot unmerged
        await db.assets.bulkAdd([manualLot, dcaLot]);
        const validReq = makeInput({
            soldQuantity: 4,
            confirmedBasis: 100,
            remainingBasis: 140,
            dcaSoldQuantity: 2,
            mixedOrderConfirmed: true,
            allocations: [
                { assetId: 1, quantity: 2, buyKind: 'manual' },
                { assetId: 2, quantity: 0, buyKind: 'dca' },
            ],
        });
        const pr = await previewStoredReconciliation(validReq);
        await applyReconciliation(validReq, pr.fingerprint);
        expect((await db.assets.get(1))?.quantity).toBe(3);
        expect((await db.assets.get(1))?.cost).toBe(20);
        expect((await db.assets.get(2))?.quantity).toBe(3);
        expect((await db.assets.get(2))!.quantity * (await db.assets.get(2))!.cost).toBeCloseTo(80, 6);
    });

    it('handles same-day UTC midnight vs next-day purchase boundary', () => {
        const sellLocalMidnight = new Date(2026, 10, 23).getTime();
        const buySameDayUtcMidnight = Date.UTC(2026, 10, 23); // 08:00 local in UTC+8
        const buyNextDayLocal = new Date(2026, 10, 24).getTime();

        expect(isLotEligibleOnSellDate(buySameDayUtcMidnight, sellLocalMidnight)).toBe(true);
        expect(isLotEligibleOnSellDate(buyNextDayLocal, sellLocalMidnight)).toBe(false);
    });

    it('deduplicates by reference and legacy unreferenced records, but allows distinct explicit references', async () => {
        const lot = makeAsset(1, 10, 100);
        await db.assets.add(lot);

        const req1 = makeInput({
            reference: 'ref-A',
            soldQuantity: 2,
            sellPrice: 120,
            confirmedBasis: 200,
            dcaSoldQuantity: 2,
            allocations: [{ assetId: 1, quantity: 0 }],
        });
        const pr1 = await previewStoredReconciliation(req1);
        await applyReconciliation(req1, pr1.fingerprint);

        // Same reference blocked
        await expect(applyReconciliation(req1, pr1.fingerprint)).rejects.toThrow(/參考編號已存在/);

        // Distinct explicit reference on same day/price/qty allowed
        const req2 = makeInput({
            reference: 'ref-B',
            soldQuantity: 2,
            sellPrice: 120,
            confirmedBasis: 200,
            dcaSoldQuantity: 2,
            allocations: [{ assetId: 1, quantity: 0 }],
        });
        const pr2 = await previewStoredReconciliation(req2);
        await applyReconciliation(req2, pr2.fingerprint);

        // Legacy unreferenced record with matching symbol/market/day/qty/price blocked
        await db.sellRecords.add({
            recordId: 'legacy-1',
            symbol: '2330.TW',
            name: 'Synthetic Semi',
            market: 'TW',
            soldQuantity: 1,
            avgCostAtSale: 100,
            sellPrice: 130,
            sellDate: new Date(2026, 10, 23).getTime(),
            realizedGain: 30,
        });
        const req3 = makeInput({
            reference: 'ref-C',
            soldQuantity: 1,
            sellPrice: 130,
            confirmedBasis: 100,
            dcaSoldQuantity: 1,
            allocations: [{ assetId: 1, quantity: 0 }],
        });
        const pr3 = await previewStoredReconciliation(req3);
        await expect(applyReconciliation(req3, pr3.fingerprint)).rejects.toThrow(/同日同股數同價格/);

        // Legacy record on a different market must NOT falsely block
        const usLot = makeAsset(2, 5, 100, {
            recordId: 'us-dup-check',
            symbol: '2330.TW',
            market: 'US',
            currency: 'USD',
        });
        await db.assets.add(usLot);
        const reqUs = makeInput({
            reference: 'ref-US',
            currency: 'USD',
            soldQuantity: 1,
            sellPrice: 130,
            confirmedBasis: 100,
            dcaSoldQuantity: 1,
            allocations: [{ assetId: 2, quantity: 0 }],
        });
        const prUs = await previewStoredReconciliation(reqUs);
        await expect(applyReconciliation(reqUs, prUs.fingerprint)).resolves.toBeDefined();
    });

    it('rejects unknown buyKind, stale fingerprint, and rolls back on DB insert error', async () => {
        expect(() =>
            previewReconciliation([makeAsset(1, 5, 100, { buyKind: undefined })], makeInput({ soldQuantity: 1, confirmedBasis: 100, allocations: [{ assetId: 1, quantity: 1 }] })),
        ).toThrow(ReconciliationError);

        await db.assets.add(makeAsset(1, 5, 100));
        const req = makeInput({ soldQuantity: 2, confirmedBasis: 200, dcaSoldQuantity: 2, allocations: [{ assetId: 1, quantity: 0 }] });
        const pr = await previewStoredReconciliation(req);

        await db.assets.update(1, { quantity: 4 });
        await expect(applyReconciliation(req, pr.fingerprint)).rejects.toThrow(/持倉已變更/);

        const freshPr = await previewStoredReconciliation(req);
        const addSpy = vi.spyOn(db.sellRecords, 'add').mockRejectedValueOnce(new Error('synthetic insert failure'));
        await expect(applyReconciliation(req, freshPr.fingerprint)).rejects.toThrow('synthetic insert failure');
        expect((await db.assets.get(1))?.quantity).toBe(4);
        addSpy.mockRestore();
    });

    it('record-only mode keeps Portfolio untouched', async () => {
        await db.assets.add(makeAsset(1, 5, 100));
        const req = makeInput({
            mode: 'record-only',
            soldQuantity: 10,
            confirmedBasis: 1000,
            allocations: [{ assetId: 1, quantity: 10, buyKind: 'dca' }],
        });
        const pr = await previewStoredReconciliation(req);
        await applyReconciliation(req, pr.fingerprint);
        expect((await db.assets.get(1))?.quantity).toBe(5);
    });

    it('defaults confirmedBasis to weighted average cost and supports allowUndatedLots & allowFlexibleAccount', async () => {
        const undatedLot = makeAsset(1, 4, 100, {
            recordId: 'undated-1',
            purchaseDate: undefined,
            poolAsOfDate: undefined,
            accountId: 'acct-A',
            currency: 'TWD',
        });
        const datedLot = makeAsset(2, 6, 150, {
            recordId: 'dated-2',
            purchaseDate: new Date(2026, 10, 20).getTime(),
            accountId: 'acct-B',
            currency: 'TWD',
        });
        const futureLot = makeAsset(3, 2, 200, {
            recordId: 'future-3',
            purchaseDate: new Date(2026, 10, 25).getTime(),
            accountId: 'acct-B',
            currency: 'TWD',
        });
        await db.assets.bulkAdd([undatedLot, datedLot, futureLot]);

        // Without allowUndatedLots / allowFlexibleAccount, strict validation rejects
        expect(() =>
            previewReconciliation(
                [undatedLot, datedLot],
                makeInput({
                    confirmedBasis: undefined,
                    soldQuantity: 2,
                    dcaSoldQuantity: 2,
                    allocations: [{ assetId: 1, quantity: 0 }, { assetId: 2, quantity: 0 }],
                }),
            ),
        ).toThrow(ReconciliationError);

        // With allowUndatedLots + allowFlexibleAccount, omitted confirmedBasis uses weighted avg (130/share)
        const req = makeInput({
            reference: 'simple-auto-1',
            confirmedBasis: undefined,
            soldQuantity: 5,
            sellPrice: 200,
            fees: 0,
            tax: 0,
            dcaSoldQuantity: 5,
            allowUndatedLots: true,
            allowFlexibleAccount: true,
            allocations: [{ assetId: 1, quantity: 0 }, { assetId: 2, quantity: 0 }],
        });
        const pr = await previewStoredReconciliation(req);
        expect(pr.basis).toBeCloseTo(650, 6); // 5 * ((4*100 + 6*150) / 10) = 5 * 130
        expect(pr.remainingBasis).toBeCloseTo(650, 6);
        expect(pr.gain).toBeCloseTo(350, 6);

        // Future lot is STILL strictly rejected even with allowUndatedLots
        expect(() =>
            previewReconciliation(
                [undatedLot, futureLot],
                makeInput({
                    confirmedBasis: undefined,
                    soldQuantity: 1,
                    dcaSoldQuantity: 1,
                    allowUndatedLots: true,
                    allowFlexibleAccount: true,
                    allocations: [{ assetId: 1, quantity: 0 }, { assetId: 3, quantity: 0 }],
                }),
            ),
        ).toThrow(/不晚於賣出日/);

        await applyReconciliation(req, pr.fingerprint);
        const after = await db.assets.toArray();
        expect(after.reduce((s, a) => s + a.quantity, 0)).toBe(7); // 10 - 5 + 2 untouched future
    });
});
