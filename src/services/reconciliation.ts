import {
    db,
    type Asset,
    type BuyKind,
    type DcaAllocationMethod,
    type DcaCostBasisMode,
    type ReconciliationAllocationRecord,
    type SellRecord,
} from '../db/database';

export type { BuyKind, DcaAllocationMethod, DcaCostBasisMode };

export class ReconciliationError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ReconciliationError';
    }
}

export interface Allocation {
    assetId: number;
    quantity: number;
    buyKind?: BuyKind;
    accountId?: string;
    currency?: string;
}

export interface ReconciliationInput {
    reference: string;
    mode: 'deduct' | 'record-only';
    sellDate: number;
    soldQuantity: number;
    sellPrice: number;
    fees?: number;
    tax?: number;
    confirmedBasis?: number;
    remainingBasis?: number;
    accountId: string;
    currency: string;
    exchangeRateAtSale?: number;
    dcaSoldQuantity?: number;
    dcaAllocationMethod?: DcaAllocationMethod;
    dcaCostBasisMode?: DcaCostBasisMode;
    mixedOrderConfirmed?: boolean;
    allowUndatedLots?: boolean;
    allowFlexibleAccount?: boolean;
    allocations: Allocation[];
}

export interface ReconciliationPreview {
    fingerprint: string;
    symbol: string;
    market: Asset['market'];
    quantity: number;
    gross: number;
    fees: number;
    tax: number;
    estimatedBasis: number;
    basis: number;
    basisDifference: number;
    gain: number;
    exchangeRateAtSale?: number;
    realizedGainTWD?: number;
    preSaleQuantity: number;
    preSaleBasis: number;
    remainingQuantity: number;
    remainingBasis: number;
    remainingBasisAdjustment: number;
    dcaAllocationMethod?: DcaAllocationMethod;
    dcaCostBasisMode?: DcaCostBasisMode;
    allocations: ReconciliationAllocationRecord[];
}

const QTY_EPS = 1e-8;
const MONEY_EPS = 0.01;
const DAY_MS = 86400000;

const isPositive = (n: number) => Number.isFinite(n) && n > 0;
const isNonNegative = (n: number) => Number.isFinite(n) && n >= 0;
const isIntQty = (n: number) => Number.isFinite(n) && Math.abs(n - Math.round(n)) < 1e-9;
const roundQty = (n: number) => Math.round(n * 1e8) / 1e8;

export function getEffectiveLotDate(asset: Pick<Asset, 'purchaseDate' | 'poolAsOfDate'>): number | undefined {
    const candidate = asset.purchaseDate ?? asset.poolAsOfDate;
    return typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : undefined;
}

export function isLotEligibleOnSellDate(lotDate: number | undefined, sellDate: number): boolean {
    if (lotDate === undefined || !Number.isFinite(lotDate) || !Number.isFinite(sellDate)) {
        return false;
    }
    if (sellDate >= DAY_MS) {
        const d = new Date(sellDate);
        if (d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0 && d.getMilliseconds() === 0) {
            const endOfLocalDay = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - 1;
            return lotDate <= endOfLocalDay;
        }
    }
    return lotDate <= sellDate;
}

function isSameLocalDay(a: number, b: number): boolean {
    if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
    if (a < DAY_MS || b < DAY_MS) return a === b;
    const da = new Date(a);
    const dbDate = new Date(b);
    return (
        da.getFullYear() === dbDate.getFullYear()
        && da.getMonth() === dbDate.getMonth()
        && da.getDate() === dbDate.getDate()
    );
}

function buildFingerprint(input: ReconciliationInput, assets: Asset[]): string {
    return JSON.stringify({
        input: {
            ...input,
            reference: input.reference.trim(),
            accountId: input.accountId.trim(),
            currency: input.currency.trim().toUpperCase(),
            dcaAllocationMethod: input.dcaAllocationMethod ?? 'pro-rata',
            dcaCostBasisMode: input.dcaCostBasisMode ?? 'proportional',
        },
        assets: assets
            .map((a) => ({
                id: a.id,
                recordId: a.recordId,
                quantity: a.quantity,
                cost: a.cost,
                symbol: a.symbol,
                market: a.market,
                buyKind: a.buyKind,
                accountId: a.accountId,
                currency: a.currency,
                purchaseDate: a.purchaseDate,
                poolAsOfDate: a.poolAsOfDate,
            }))
            .sort((a, b) => (a.id ?? 0) - (b.id ?? 0)),
    });
}

interface ValidItem {
    allocation: Allocation;
    asset: Asset;
    kind: BuyKind;
    lotDate: number | undefined;
}

function distributeDcaShares(
    dcaItems: ValidItem[],
    dcaQty: number,
    dcaSold: number,
    method: DcaAllocationMethod,
    integerMode: boolean,
): Map<number, number> {
    const distributed = new Map<number, number>();
    if (dcaItems.length === 0 || dcaSold <= QTY_EPS || dcaQty <= QTY_EPS) {
        return distributed;
    }

    if (method === 'fifo') {
        const sorted = [...dcaItems].sort(
            (a, b) => (a.lotDate ?? 0) - (b.lotDate ?? 0) || (a.asset.id ?? 0) - (b.asset.id ?? 0),
        );
        let remaining = dcaSold;
        for (const item of sorted) {
            if (remaining <= QTY_EPS) {
                distributed.set(item.asset.id!, 0);
                continue;
            }
            const rawTake = Math.min(item.asset.quantity, remaining);
            const take = integerMode ? Math.round(rawTake) : roundQty(rawTake);
            distributed.set(item.asset.id!, take);
            remaining = integerMode ? Math.round(remaining - take) : roundQty(remaining - take);
        }
        return distributed;
    }

    // pro-rata
    if (integerMode && isIntQty(dcaSold)) {
        const target = Math.round(dcaSold);
        const portions = dcaItems.map((item) => {
            const exact = (target * item.asset.quantity) / dcaQty;
            const floored = Math.min(Math.round(item.asset.quantity), Math.floor(exact + 1e-12));
            return {
                id: item.asset.id!,
                cap: Math.round(item.asset.quantity),
                qty: floored,
                frac: exact - Math.floor(exact + 1e-12),
                date: item.lotDate ?? 0,
            };
        });
        let remainder = target - portions.reduce((sum, p) => sum + p.qty, 0);
        const ranked = [...portions].sort((a, b) => (b.frac - a.frac) || (a.date - b.date) || (a.id - b.id));
        while (remainder > 0) {
            let progressed = false;
            for (const part of ranked) {
                if (remainder <= 0) break;
                if (part.qty < part.cap) {
                    part.qty += 1;
                    remainder -= 1;
                    progressed = true;
                }
            }
            if (!progressed) break;
        }
        for (const part of portions) {
            distributed.set(part.id, part.qty);
        }
        return distributed;
    }

    // fractional pro-rata (US / Crypto or fractional TW holdings)
    const portions = dcaItems.map((item) => {
        const exact = dcaSold * (item.asset.quantity / dcaQty);
        return {
            id: item.asset.id!,
            cap: item.asset.quantity,
            qty: Math.min(item.asset.quantity, roundQty(exact)),
            date: item.lotDate ?? 0,
        };
    });
    let remainder = roundQty(dcaSold - portions.reduce((sum, p) => sum + p.qty, 0));
    if (Math.abs(remainder) > 0) {
        const byCapacity = [...portions].sort((a, b) => {
            const aRoom = remainder > 0 ? a.cap - a.qty : a.qty;
            const bRoom = remainder > 0 ? b.cap - b.qty : b.qty;
            return bRoom - aRoom || a.date - b.date || a.id - b.id;
        });
        for (const part of byCapacity) {
            if (Math.abs(remainder) <= 0) break;
            if (remainder > 0) {
                const room = roundQty(part.cap - part.qty);
                if (room <= 0) continue;
                const delta = Math.min(room, remainder);
                part.qty = roundQty(part.qty + delta);
                remainder = roundQty(remainder - delta);
            } else {
                const room = part.qty;
                if (room <= 0) continue;
                const delta = Math.min(room, Math.abs(remainder));
                part.qty = roundQty(part.qty - delta);
                remainder = roundQty(remainder + delta);
            }
        }
    }
    for (const part of portions) {
        distributed.set(part.id, part.qty);
    }
    return distributed;
}

export function previewReconciliation(
    assets: Asset[],
    input: ReconciliationInput,
): ReconciliationPreview {
    const reference = input.reference.trim();
    const accountId = input.accountId?.trim() ?? '';
    const currency = input.currency?.trim().toUpperCase() ?? '';
    const fees = input.fees ?? 0;
    const tax = input.tax ?? 0;
    const dcaAllocationMethod: DcaAllocationMethod = input.dcaAllocationMethod ?? 'pro-rata';
    const dcaCostBasisMode: DcaCostBasisMode = input.dcaCostBasisMode ?? 'proportional';

    if (
        !reference
        || !Number.isFinite(input.sellDate)
        || !isPositive(input.soldQuantity)
        || !isPositive(input.sellPrice)
        || (input.confirmedBasis !== undefined && !isPositive(input.confirmedBasis))
        || !isNonNegative(fees)
        || !isNonNegative(tax)
        || !accountId
        || !currency
    ) {
        throw new ReconciliationError('賣出或帳戶資料無效');
    }

    if (
        !input.allocations.length
        || new Set(input.allocations.map((a) => a.assetId)).size !== input.allocations.length
    ) {
        throw new ReconciliationError('請明確選擇不重複的持倉批次');
    }

    const byId = new Map(assets.map((a) => [a.id, a]));
    const selectedRaw = input.allocations.map((allocation) => ({
        allocation,
        asset: byId.get(allocation.assetId),
    }));

    if (
        selectedRaw.some(
            (x) =>
                !x.asset
                || x.asset.id === undefined
                || !x.asset.recordId
                || !isPositive(x.asset.cost)
                || !isNonNegative(x.asset.quantity),
        )
    ) {
        throw new ReconciliationError('持倉資料無效');
    }

    const first = selectedRaw[0].asset!;
    if (first.market !== 'TW' && input.exchangeRateAtSale !== undefined && !isPositive(input.exchangeRateAtSale)) {
        throw new ReconciliationError('賣出匯率須大於 0');
    }

    const isTwIntegerMode = first.market === 'TW' && selectedRaw.every((x) => isIntQty(x.asset!.quantity));
    if (isTwIntegerMode && !isIntQty(input.soldQuantity)) {
        throw new ReconciliationError('台股整數持倉的賣出股數須為整數');
    }

    const valid: ValidItem[] = [];
    for (const { allocation, asset } of selectedRaw as Array<{ allocation: Allocation; asset: Asset }>) {
        if (asset.symbol !== first.symbol || asset.market !== first.market) {
            throw new ReconciliationError('標的或市場不一致');
        }
        const resolvedAccount = allocation.accountId?.trim() || asset.accountId?.trim() || (input.allowFlexibleAccount ? accountId : '');
        const resolvedCurrency = (allocation.currency?.trim() || asset.currency?.trim() || (input.allowFlexibleAccount ? currency : '')).toUpperCase();
        if (
            !input.allowFlexibleAccount
            && (
                (asset.accountId !== undefined && asset.accountId !== accountId)
                || (asset.currency !== undefined && asset.currency.toUpperCase() !== currency)
                || resolvedAccount !== accountId
                || resolvedCurrency !== currency
            )
        ) {
            throw new ReconciliationError('帳戶或幣別未明確對應');
        }

        const lotDate = getEffectiveLotDate(asset);
        const dateEligible = lotDate === undefined
            ? Boolean(input.allowUndatedLots)
            : isLotEligibleOnSellDate(lotDate, input.sellDate);
        if (input.mode === 'deduct' && !dateEligible) {
            throw new ReconciliationError('扣抵需要已知且不晚於賣出日的買入日期');
        }
        if (!isNonNegative(allocation.quantity)) {
            throw new ReconciliationError('股數須為非負數');
        }
        if (isTwIntegerMode && !isIntQty(allocation.quantity)) {
            throw new ReconciliationError('台股整數持倉的批次股數須為整數');
        }

        const kind: BuyKind = allocation.buyKind ?? asset.buyKind ?? 'unknown';
        if (kind === 'unknown') {
            throw new ReconciliationError('買入類型尚未確認');
        }
        if (input.mode === 'deduct' && kind === 'manual' && allocation.quantity > asset.quantity + QTY_EPS) {
            throw new ReconciliationError('賣出數量超過批次持倉');
        }

        valid.push({ allocation, asset, kind, lotDate });
    }

    const dcaItems = valid.filter((x) => x.kind === 'dca');
    const manualItems = valid.filter((x) => x.kind === 'manual');

    const dcaQty = roundQty(dcaItems.reduce((sum, x) => sum + x.asset.quantity, 0));
    const dcaPreSaleBasis = dcaItems.reduce((sum, x) => sum + x.asset.quantity * x.asset.cost, 0);
    const manualSold = roundQty(manualItems.reduce((sum, x) => sum + x.allocation.quantity, 0));

    let dcaSold: number;
    if (input.dcaSoldQuantity !== undefined) {
        if (!isNonNegative(input.dcaSoldQuantity)) {
            throw new ReconciliationError('定期定額賣出股數須為非負數');
        }
        if (isTwIntegerMode && !isIntQty(input.dcaSoldQuantity)) {
            throw new ReconciliationError('台股整數持倉的定期定額賣出股數須為整數');
        }
        if (input.dcaSoldQuantity > QTY_EPS && dcaItems.length === 0) {
            throw new ReconciliationError('尚未選取任何定期定額批次');
        }
        dcaSold = input.dcaSoldQuantity;
    } else {
        dcaSold = roundQty(dcaItems.reduce((sum, x) => sum + x.allocation.quantity, 0));
    }

    if (input.mode === 'deduct') {
        if (dcaSold > dcaQty + QTY_EPS) {
            throw new ReconciliationError('定期定額賣出股數超過已選定庫存');
        }
        if (Math.abs(dcaSold + manualSold - input.soldQuantity) > QTY_EPS) {
            throw new ReconciliationError('批次股數與賣出股數不符');
        }
        if (dcaSold > QTY_EPS && manualSold > QTY_EPS && !input.mixedOrderConfirmed) {
            throw new ReconciliationError('混合一般買入與定期定額賣出須明確勾選確認該市場／券商沖銷順序');
        }
    }

    const distributed = input.mode === 'deduct'
        ? distributeDcaShares(dcaItems, dcaQty, dcaSold, dcaAllocationMethod, isTwIntegerMode)
        : new Map<number, number>();

    const preSaleQuantity = roundQty(valid.reduce((sum, x) => sum + x.asset.quantity, 0));
    const preSaleBasis = valid.reduce((sum, x) => sum + x.asset.quantity * x.asset.cost, 0);
    const manualRemainingBasis = manualItems.reduce(
        (sum, x) => sum + Math.max(0, x.asset.quantity - (input.mode === 'deduct' ? x.allocation.quantity : 0)) * x.asset.cost,
        0,
    );
    const dcaRemainingQty = input.mode === 'deduct' ? roundQty(Math.max(0, dcaQty - dcaSold)) : dcaQty;
    const remainingQuantity = input.mode === 'deduct'
        ? roundQty(Math.max(0, preSaleQuantity - input.soldQuantity))
        : preSaleQuantity;
    const closed = input.mode === 'deduct' && remainingQuantity <= QTY_EPS;

    const estimatedBasis = input.mode === 'deduct'
        ? manualItems.reduce((sum, x) => sum + x.allocation.quantity * x.asset.cost, 0)
            + (dcaQty > QTY_EPS ? dcaSold * (dcaPreSaleBasis / dcaQty) : 0)
        : (dcaQty > QTY_EPS && manualItems.length === 0
            ? input.soldQuantity * (dcaPreSaleBasis / dcaQty)
            : valid.reduce((sum, x) => sum + x.allocation.quantity * x.asset.cost, 0));

    if (!isPositive(estimatedBasis)) {
        throw new ReconciliationError('估算賣出成本無效');
    }
    const effectiveConfirmedBasis = input.confirmedBasis ?? estimatedBasis;

    const defaultRemainingBasis = (() => {
        if (input.mode === 'record-only') return preSaleBasis;
        if (closed) return 0;
        if (dcaRemainingQty <= QTY_EPS) return manualRemainingBasis;
        if (dcaSold <= QTY_EPS) return manualRemainingBasis + dcaPreSaleBasis;
        return preSaleBasis - effectiveConfirmedBasis;
    })();

    const rest = input.mode === 'record-only'
        ? (input.remainingBasis ?? preSaleBasis)
        : (input.remainingBasis ?? defaultRemainingBasis);

    if (!Number.isFinite(rest) || rest < -MONEY_EPS) {
        throw new ReconciliationError('剩餘成本無效');
    }
    if (closed && Math.abs(rest) > MONEY_EPS) {
        throw new ReconciliationError('已全數賣出時，剩餘成本必須為 0');
    }
    if (!closed && rest <= MONEY_EPS) {
        throw new ReconciliationError('仍有剩餘股數時，剩餘成本必須大於 0');
    }
    if (input.mode === 'record-only' && input.remainingBasis !== undefined && Math.abs(input.remainingBasis - preSaleBasis) > MONEY_EPS) {
        throw new ReconciliationError('僅補登模式不會修改庫存，剩餘成本須留空或等於目前選取成本');
    }
    if (input.mode === 'deduct' && dcaSold <= QTY_EPS && input.remainingBasis !== undefined && Math.abs(input.remainingBasis - manualRemainingBasis - dcaPreSaleBasis) > MONEY_EPS) {
        throw new ReconciliationError('純一般買入扣抵維持各批次原成本，剩餘成本須留空或等於剩餘批次成本');
    }
    if (input.mode === 'deduct' && dcaSold > QTY_EPS && dcaRemainingQty <= QTY_EPS && input.remainingBasis !== undefined && Math.abs(input.remainingBasis - manualRemainingBasis) > MONEY_EPS) {
        throw new ReconciliationError('定期定額已全數賣出，剩餘成本必須等於保留之一般買入成本');
    }
    if (input.mode === 'deduct' && dcaSold > QTY_EPS && dcaRemainingQty > QTY_EPS && (rest - manualRemainingBasis) <= MONEY_EPS) {
        throw new ReconciliationError('剩餘成本必須大於保留之一般買入成本，才能分配給剩餘定期定額批次');
    }

    const dcaRemainingBasis = Math.max(0, rest - manualRemainingBasis);
    const survivingDca = dcaItems
        .map((item) => {
            const soldQty = input.mode === 'deduct' ? (distributed.get(item.asset.id!) ?? 0) : 0;
            const newQty = input.mode === 'deduct' ? roundQty(Math.max(0, item.asset.quantity - soldQty)) : item.asset.quantity;
            return { item, soldQty, newQty };
        })
        .filter((x) => x.newQty > QTY_EPS);

    const rawSurvivingDcaBasis = survivingDca.reduce((sum, x) => sum + x.newQty * x.item.asset.cost, 0);
    const dcaCostScale = (
        input.mode === 'deduct'
        && dcaSold > QTY_EPS
        && dcaCostBasisMode === 'proportional'
        && rawSurvivingDcaBasis > 0
    )
        ? dcaRemainingBasis / rawSurvivingDcaBasis
        : 1;
    const dcaWeightedAvgCost = dcaRemainingQty > QTY_EPS ? dcaRemainingBasis / dcaRemainingQty : 0;

    const allocations: ReconciliationAllocationRecord[] = valid.map((item) => {
        const { allocation, asset, kind } = item;
        const soldQty = input.mode === 'record-only'
            ? allocation.quantity
            : (kind === 'dca' ? (distributed.get(asset.id!) ?? 0) : allocation.quantity);
        const newQty = input.mode === 'record-only'
            ? asset.quantity
            : roundQty(Math.max(0, asset.quantity - soldQty));

        let newCost = asset.cost;
        if (input.mode === 'deduct' && kind === 'dca') {
            if (newQty <= QTY_EPS) {
                newCost = 0;
            } else if (dcaSold > QTY_EPS) {
                newCost = dcaCostBasisMode === 'weighted-average'
                    ? dcaWeightedAvgCost
                    : asset.cost * dcaCostScale;
            }
        }

        const allocatedBasis = kind === 'dca' && dcaQty > QTY_EPS
            ? soldQty * (dcaPreSaleBasis / dcaQty)
            : soldQty * asset.cost;

        return {
            assetId: asset.id!,
            recordId: asset.recordId,
            buyKind: kind,
            quantity: soldQty,
            originalQuantity: asset.quantity,
            originalCost: asset.cost,
            newQuantity: newQty,
            newCost,
            originalPurchaseDate: asset.purchaseDate,
            originalPoolAsOfDate: asset.poolAsOfDate,
            originalAccountId: asset.accountId,
            originalCurrency: asset.currency,
            accountId: allocation.accountId?.trim() || asset.accountId || accountId,
            currency: (allocation.currency?.trim() || asset.currency || currency).toUpperCase(),
            allocatedBasis,
        };
    });

    const gross = input.soldQuantity * input.sellPrice;
    const gain = gross - effectiveConfirmedBasis - fees - tax;
    const exchangeRateAtSale = first.market !== 'TW' ? input.exchangeRateAtSale : undefined;
    const realizedGainTWD = first.market !== 'TW' && exchangeRateAtSale !== undefined
        ? gain * exchangeRateAtSale
        : undefined;
    const normalizedRest = closed ? 0 : rest;
    const expectedBookRemainingBasis = Math.max(0, preSaleBasis - effectiveConfirmedBasis);

    return {
        fingerprint: buildFingerprint(input, valid.map((x) => x.asset)),
        symbol: first.symbol,
        market: first.market,
        quantity: input.soldQuantity,
        gross,
        fees,
        tax,
        estimatedBasis,
        basis: effectiveConfirmedBasis,
        basisDifference: effectiveConfirmedBasis - estimatedBasis,
        gain,
        exchangeRateAtSale,
        realizedGainTWD,
        preSaleQuantity,
        preSaleBasis,
        remainingQuantity,
        remainingBasis: normalizedRest,
        remainingBasisAdjustment: input.mode === 'deduct' ? normalizedRest - expectedBookRemainingBasis : 0,
        dcaAllocationMethod: dcaItems.length > 0 ? dcaAllocationMethod : undefined,
        dcaCostBasisMode: dcaItems.length > 0 ? dcaCostBasisMode : undefined,
        allocations,
    };
}

export async function previewStoredReconciliation(input: ReconciliationInput): Promise<ReconciliationPreview> {
    const assets = await Promise.all(input.allocations.map((a) => db.assets.get(a.assetId)));
    if (assets.some((a) => !a)) {
        throw new ReconciliationError('持倉不存在');
    }
    return previewReconciliation(assets as Asset[], input);
}

export async function applyReconciliation(
    input: ReconciliationInput,
    expectedFingerprint: string,
): Promise<SellRecord> {
    return db.transaction('rw', db.assets, db.sellRecords, async () => {
        const reference = input.reference.trim();
        if (await db.sellRecords.where('recordId').equals(reference).count()) {
            throw new ReconciliationError('此交易參考編號已存在，避免重複入帳');
        }

        const live = await Promise.all(input.allocations.map((a) => db.assets.get(a.assetId)));
        if (live.some((a) => !a)) {
            throw new ReconciliationError('持倉不存在');
        }

        const result = previewReconciliation(live as Asset[], input);
        if (result.fingerprint !== expectedFingerprint) {
            throw new ReconciliationError('持倉已變更，請重新預覽');
        }

        const duplicate = await db.sellRecords
            .where('symbol')
            .equals(result.symbol)
            .filter((r) => {
                if (r.reconciliation?.reference === reference) return true;
                if (r.reconciliation?.reference) return false;
                return (
                    r.market === result.market
                    && isSameLocalDay(r.sellDate, input.sellDate)
                    && Math.abs(r.soldQuantity - input.soldQuantity) <= QTY_EPS
                    && Math.abs(r.sellPrice - input.sellPrice) <= 1e-6
                );
            })
            .first();

        if (duplicate) {
            if (duplicate.reconciliation?.reference === reference) {
                throw new ReconciliationError('此交易參考編號已存在，避免重複入帳');
            }
            throw new ReconciliationError('偵測到同日同股數同價格的既有賣出紀錄，請確認避免重複入帳');
        }

        const relevantDates = result.allocations
            .filter((a) => input.mode === 'record-only' || a.quantity > QTY_EPS)
            .map((a) => a.originalPurchaseDate ?? a.originalPoolAsOfDate)
            .filter((d): d is number => typeof d === 'number' && Number.isFinite(d));
        const purchaseDateSnapshot = relevantDates.length > 0 ? Math.min(...relevantDates) : undefined;
        const holdingDays = purchaseDateSnapshot !== undefined
            ? Math.max(0, Math.floor((input.sellDate - purchaseDateSnapshot) / DAY_MS))
            : undefined;

        const record: SellRecord = {
            recordId: reference,
            symbol: result.symbol,
            name: live[0]!.name,
            market: result.market,
            soldQuantity: input.soldQuantity,
            avgCostAtSale: result.basis / input.soldQuantity,
            sellPrice: input.sellPrice,
            sellDate: input.sellDate,
            purchaseDateSnapshot,
            holdingDays,
            exchangeRateAtSale: result.exchangeRateAtSale,
            realizedGain: result.gain,
            realizedGainTWD: result.realizedGainTWD,
            fees: input.fees,
            reconciliation: {
                reference,
                mode: input.mode,
                accountId: input.accountId.trim(),
                currency: input.currency.trim().toUpperCase(),
                dcaAllocationMethod: result.dcaAllocationMethod,
                dcaCostBasisMode: result.dcaCostBasisMode,
                mixedOrderConfirmed: input.mixedOrderConfirmed || undefined,
                tax: input.tax,
                estimatedBasis: result.estimatedBasis,
                confirmedBasis: result.basis,
                remainingBasis: input.remainingBasis,
                allocations: result.allocations,
            },
        };

        // Scheme 2: keep every surviving lot unmerged with its original purchaseDate intact
        if (input.mode === 'deduct') {
            const now = Date.now();
            for (const alloc of result.allocations) {
                if (alloc.newQuantity <= QTY_EPS) {
                    await db.assets.delete(alloc.assetId);
                } else {
                    await db.assets.update(alloc.assetId, {
                        quantity: alloc.newQuantity,
                        cost: alloc.newCost,
                        buyKind: alloc.buyKind,
                        accountId: alloc.accountId,
                        currency: alloc.currency,
                        lastUpdated: now,
                    });
                }
            }
        }

        await db.sellRecords.add(record);
        return record;
    });
}
