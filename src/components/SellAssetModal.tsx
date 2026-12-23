import React, { useState, useEffect, useMemo } from 'react';
import { X } from 'lucide-react';
import { db, type Asset, type BuyKind, type DcaAllocationMethod, type DcaCostBasisMode } from '../db/database';
import { sellAsset, ValidationError } from '../services/portfolio';
import {
    applyReconciliation,
    getEffectiveLotDate,
    isLotEligibleOnSellDate,
    previewReconciliation,
    ReconciliationError,
    type Allocation,
    type ReconciliationInput,
    type ReconciliationPreview,
} from '../services/reconciliation';
import { translations, Language } from '../translations';

interface SellAssetModalProps {
    isOpen: boolean;
    onClose: () => void;
    asset: Asset | null;
    currentExchangeRate: number;
    onSold?: () => void;
    language: Language;
}

function parseLocalDateInput(dateStr: string): number {
    if (!dateStr) {
        const n = new Date();
        return new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime();
    }
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d).getTime();
}

function formatLotDate(ts: number | undefined, unknownLabel: string): string {
    if (ts === undefined || !Number.isFinite(ts)) return unknownLabel;
    return new Date(ts).toLocaleDateString();
}

function formatQty(value: number): string {
    if (!Number.isFinite(value)) return '0';
    return value.toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function formatMoney(value: number): string {
    if (!Number.isFinite(value)) return '0';
    return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

const SellAssetModal: React.FC<SellAssetModalProps> = ({
    isOpen,
    onClose,
    asset,
    currentExchangeRate,
    onSold,
    language,
}) => {
    const t = (key: keyof typeof translations.en) =>
        translations[language][key] || translations.en[key] || key;

    const [soldQuantity, setSoldQuantity] = useState('');
    const [sellPrice, setSellPrice] = useState('');
    const [sellDateStr, setSellDateStr] = useState('');
    const [fees, setFees] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [reconcile, setReconcile] = useState(false);
    const [lots, setLots] = useState<Asset[]>([]);
    const [allocations, setAllocations] = useState<Allocation[]>([]);
    const [mode, setMode] = useState<'deduct' | 'record-only'>('deduct');
    const [reference, setReference] = useState('');
    const [confirmedBasis, setConfirmedBasis] = useState('');
    const [remainingBasis, setRemainingBasis] = useState('');
    const [tax, setTax] = useState('');
    const [accountId, setAccountId] = useState('');
    const [currency, setCurrency] = useState('');
    const [exchangeRateInput, setExchangeRateInput] = useState('');
    const [dcaSoldQtyInput, setDcaSoldQtyInput] = useState('');
    const [dcaAllocationMethod, setDcaAllocationMethod] = useState<DcaAllocationMethod>('pro-rata');
    const [dcaCostBasisMode, setDcaCostBasisMode] = useState<DcaCostBasisMode>('proportional');
    const [mixedOrderConfirmed, setMixedOrderConfirmed] = useState(false);
    const [reconciliationPreview, setReconciliationPreview] = useState<ReconciliationPreview | null>(null);

    const today = new Date().toLocaleDateString('sv');

    useEffect(() => {
        if (!isOpen || !asset) return;
        setSoldQuantity('');
        setSellPrice(asset.currentPrice ? String(asset.currentPrice) : '');
        setSellDateStr(today);
        setFees('');
        setError(null);
        setIsSubmitting(false);
        setReconcile(false);
        setLots([]);
        setAllocations([]);
        setMode('deduct');
        setReference('');
        setConfirmedBasis('');
        setRemainingBasis('');
        setTax('');
        setAccountId(asset.accountId ?? '');
        setCurrency(asset.currency ?? (asset.market === 'TW' ? 'TWD' : 'USD'));
        setExchangeRateInput(asset.market !== 'TW' && currentExchangeRate > 0 ? String(currentExchangeRate) : '');
        setDcaSoldQtyInput('');
        setDcaAllocationMethod('pro-rata');
        setDcaCostBasisMode('proportional');
        setMixedOrderConfirmed(false);
        setReconciliationPreview(null);
    }, [isOpen, asset, currentExchangeRate]);

    const resetLoadedLots = () => {
        setLots([]);
        setAllocations([]);
        setDcaSoldQtyInput('');
        setMixedOrderConfirmed(false);
        setReconciliationPreview(null);
    };

    const preview = useMemo(() => {
        if (!asset) return null;
        const qty = parseFloat(soldQuantity);
        const price = parseFloat(sellPrice);
        const feesNum = parseFloat(fees) || 0;
        if (isNaN(qty) || isNaN(price) || qty <= 0 || price <= 0) return null;
        const gain = (price - asset.cost) * qty - feesNum;
        let gainTWD: number | undefined;
        if (asset.market !== 'TW') gainTWD = gain * currentExchangeRate;
        return { gain, gainTWD };
    }, [soldQuantity, sellPrice, fees, asset, currentExchangeRate]);

    const selectedSummary = useMemo(() => {
        const byId = new Map(lots.map((l) => [l.id, l]));
        let dcaCount = 0;
        let dcaTotalQty = 0;
        let dcaTotalBasis = 0;
        let manualSoldQty = 0;

        for (const alloc of allocations) {
            const lot = byId.get(alloc.assetId);
            if (!lot) continue;
            const kind = alloc.buyKind ?? lot.buyKind ?? 'unknown';
            if (kind === 'dca') {
                dcaCount += 1;
                dcaTotalQty += lot.quantity;
                dcaTotalBasis += lot.quantity * lot.cost;
            } else if (kind === 'manual') {
                manualSoldQty += alloc.quantity || 0;
            }
        }
        const dcaAvgCost = dcaTotalQty > 0 ? dcaTotalBasis / dcaTotalQty : 0;
        return { dcaCount, dcaTotalQty, dcaAvgCost, manualSoldQty };
    }, [lots, allocations]);

    const effectiveDcaSoldStr = dcaSoldQtyInput !== ''
        ? dcaSoldQtyInput
        : (selectedSummary.dcaCount > 0 && selectedSummary.manualSoldQty === 0 ? soldQuantity : '');
    const effectiveDcaSoldNum = Number(effectiveDcaSoldStr) || 0;
    const isMixedSale = mode === 'deduct' && effectiveDcaSoldNum > 0 && selectedSummary.manualSoldQty > 0;
    const isBackdated = sellDateStr !== today;

    if (!isOpen || !asset) return null;

    const loadLots = async () => {
        const sellDateMs = parseLocalDateInput(sellDateStr);
        const targetAccount = accountId.trim();
        const targetCurrency = currency.trim().toUpperCase();
        const all = await db.assets.toArray();
        const matching = all
            .filter(
                (l) =>
                    l.symbol === asset.symbol
                    && l.market === asset.market
                    && (!l.accountId || !targetAccount || l.accountId === targetAccount)
                    && (!l.currency || !targetCurrency || l.currency.toUpperCase() === targetCurrency)
                    && (mode === 'record-only' || isLotEligibleOnSellDate(getEffectiveLotDate(l), sellDateMs)),
            )
            .sort((a, b) => (getEffectiveLotDate(a) ?? 0) - (getEffectiveLotDate(b) ?? 0) || (a.id ?? 0) - (b.id ?? 0));
        setLots(matching);
        setAllocations([]);
        setDcaSoldQtyInput('');
        setMixedOrderConfirmed(false);
        setReconciliationPreview(null);
        setError(null);
    };

    const toggleLot = (lot: Asset, checked: boolean) => {
        setAllocations((old) => {
            if (!checked) return old.filter((a) => a.assetId !== lot.id);
            if (old.some((a) => a.assetId === lot.id)) return old;
            return [
                ...old,
                {
                    assetId: lot.id!,
                    quantity: 0,
                    buyKind: lot.buyKind ?? 'unknown',
                    accountId: accountId.trim(),
                    currency: currency.trim().toUpperCase(),
                },
            ];
        });
        setReconciliationPreview(null);
    };

    const selectAllLots = () => {
        setAllocations(
            lots.map((lot) => ({
                assetId: lot.id!,
                quantity: 0,
                buyKind: lot.buyKind ?? 'unknown',
                accountId: accountId.trim(),
                currency: currency.trim().toUpperCase(),
            })),
        );
        setReconciliationPreview(null);
    };

    const markAllUnknownAs = (targetKind: BuyKind) => {
        setAllocations((old) =>
            old.map((a) => (a.buyKind === 'unknown' ? { ...a, buyKind: targetKind } : a)),
        );
        setReconciliationPreview(null);
    };

    const updateAllocation = (assetId: number, update: Partial<Allocation>) => {
        setAllocations((old) => old.map((a) => (a.assetId === assetId ? { ...a, ...update } : a)));
        setReconciliationPreview(null);
    };

    const makeReconciliationInput = (): ReconciliationInput => {
        const cleanAccount = accountId.trim();
        const cleanCurrency = currency.trim().toUpperCase();
        const hasDcaSelected = selectedSummary.dcaCount > 0;
        const parsedRate = asset.market !== 'TW' && exchangeRateInput.trim() !== ''
            ? Number(exchangeRateInput)
            : (asset.market !== 'TW' && currentExchangeRate > 0 ? currentExchangeRate : undefined);

        return {
            reference: reference.trim(),
            mode,
            accountId: cleanAccount,
            currency: cleanCurrency,
            sellDate: parseLocalDateInput(sellDateStr),
            soldQuantity: Number(soldQuantity),
            sellPrice: Number(sellPrice),
            fees: Number(fees) || 0,
            tax: Number(tax) || 0,
            confirmedBasis: Number(confirmedBasis),
            remainingBasis: remainingBasis.trim() === '' ? undefined : Number(remainingBasis),
            exchangeRateAtSale: parsedRate,
            dcaSoldQuantity: mode === 'deduct' && hasDcaSelected
                ? (effectiveDcaSoldStr.trim() === '' ? 0 : Number(effectiveDcaSoldStr))
                : undefined,
            dcaAllocationMethod: hasDcaSelected ? dcaAllocationMethod : undefined,
            dcaCostBasisMode: hasDcaSelected ? dcaCostBasisMode : undefined,
            mixedOrderConfirmed: isMixedSale ? mixedOrderConfirmed : undefined,
            allocations: allocations.map((a) => ({
                ...a,
                accountId: cleanAccount,
                currency: cleanCurrency,
            })),
        };
    };

    const handleReconciliationPreview = () => {
        try {
            const result = previewReconciliation(lots, makeReconciliationInput());
            setReconciliationPreview(result);
            setError(null);
        } catch (e) {
            setReconciliationPreview(null);
            setError(e instanceof Error ? e.message : t('sellFailedError'));
        }
    };

    const handleSubmit = async () => {
        if (isSubmitting) return;
        setError(null);

        const qty = parseFloat(soldQuantity);
        const price = parseFloat(sellPrice);
        const feesNum = fees ? parseFloat(fees) : undefined;

        if (isNaN(qty) || qty <= 0) { setError(t('invalidQtyError')); return; }
        if (!reconcile && qty > asset.quantity) { setError(t('exceedsHoldingsError')); return; }
        if (isNaN(price) || price <= 0) { setError(t('invalidSellPriceError')); return; }
        if (feesNum !== undefined && isNaN(feesNum)) { setError(t('invalidFeesError')); return; }

        const sellDate = parseLocalDateInput(sellDateStr);

        setIsSubmitting(true);
        try {
            if (reconcile) {
                if (!reconciliationPreview) {
                    throw new ReconciliationError(t('reconciliationPreviewRequired'));
                }
                await applyReconciliation(makeReconciliationInput(), reconciliationPreview.fingerprint);
                onSold?.();
                onClose();
                return;
            }
            await sellAsset({
                assetId: asset.id!,
                soldQuantity: qty,
                sellPrice: price,
                sellDate,
                fees: feesNum,
                exchangeRateAtSale: asset.market !== 'TW' ? currentExchangeRate : undefined,
            });
            onSold?.();
            onClose();
        } catch (e) {
            if (e instanceof ValidationError || e instanceof ReconciliationError) {
                setError(e.message);
            } else {
                setError(t('sellFailedError'));
            }
            setIsSubmitting(false);
        }
    };

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{t('soldAction')} {asset.symbol}</h2>
                    <button className="modal-close-btn" onClick={onClose}><X size={20} /></button>
                </div>

                <div className="modal-body">
                    <div className="form-group">
                        <label>{t('heldQuantity')}</label>
                        <div className="readonly-value">{asset.quantity}</div>
                    </div>

                    <div className="form-group">
                        <label>{t('sellQuantity')} *</label>
                        <input
                            type="number"
                            min="0"
                            max={reconcile ? undefined : asset.quantity}
                            step="any"
                            value={soldQuantity}
                            onChange={e => {
                                setSoldQuantity(e.target.value);
                                setError(null);
                                setReconciliationPreview(null);
                            }}
                            placeholder={`Max ${asset.quantity}`}
                            className="modal-input"
                        />
                    </div>

                    <div className="form-group">
                        <label>{t('sellPriceLabel')} *</label>
                        <input
                            type="number"
                            min="0"
                            step="any"
                            value={sellPrice}
                            onChange={e => {
                                setSellPrice(e.target.value);
                                setError(null);
                                setReconciliationPreview(null);
                            }}
                            placeholder={t('pricePerUnit')}
                            className="modal-input"
                        />
                    </div>

                    <div className="form-group">
                        <label>{t('sellDateLabel')} *</label>
                        <input
                            type="date"
                            value={sellDateStr}
                            onChange={e => {
                                setSellDateStr(e.target.value);
                                setError(null);
                                resetLoadedLots();
                            }}
                            className="modal-input"
                        />
                    </div>

                    <div className="form-group">
                        <label>{t('feesLabel')}</label>
                        <input
                            type="number"
                            min="0"
                            step="any"
                            value={fees}
                            onChange={e => {
                                setFees(e.target.value);
                                setError(null);
                                setReconciliationPreview(null);
                            }}
                            placeholder="0"
                            className="modal-input"
                        />
                    </div>

                    <label className="reconciliation-toggle">
                        <input
                            type="checkbox"
                            checked={reconcile}
                            onChange={e => {
                                setReconcile(e.target.checked);
                                resetLoadedLots();
                                setError(null);
                            }}
                        />{' '}
                        {t('reconciliationMode')}
                    </label>

                    {reconcile && (
                        <section className="reconciliation-panel">
                            <p className="reconciliation-help">
                                {t(mode === 'record-only' ? 'reconciliationRecordOnlyHelp' : 'reconciliationHelp')}
                            </p>

                            <label className="reconciliation-field">
                                {t('reconciliationReference')} *
                                <input
                                    className="modal-input"
                                    value={reference}
                                    onChange={e => {
                                        setReference(e.target.value);
                                        setReconciliationPreview(null);
                                    }}
                                />
                            </label>

                            <div className="form-row reconciliation-grid-2">
                                <label className="reconciliation-field">
                                    {t('reconciliationAccount')} *
                                    <input
                                        className="modal-input"
                                        value={accountId}
                                        onChange={e => {
                                            setAccountId(e.target.value);
                                            resetLoadedLots();
                                        }}
                                    />
                                </label>
                                <label className="reconciliation-field">
                                    {t('reconciliationCurrency')} *
                                    <input
                                        className="modal-input"
                                        value={currency}
                                        onChange={e => {
                                            setCurrency(e.target.value);
                                            resetLoadedLots();
                                        }}
                                    />
                                </label>
                            </div>

                            {asset.market !== 'TW' && (
                                <label className="reconciliation-field">
                                    {t('reconciliationExchangeRate')}
                                    <input
                                        className="modal-input"
                                        type="number"
                                        min="0"
                                        step="any"
                                        value={exchangeRateInput}
                                        onChange={e => {
                                            setExchangeRateInput(e.target.value);
                                            setReconciliationPreview(null);
                                        }}
                                    />
                                </label>
                            )}

                            <label className="reconciliation-field">
                                {t('reconciliationModeLabel')}
                                <select
                                    className="modal-input"
                                    value={mode}
                                    onChange={e => {
                                        setMode(e.target.value as 'deduct' | 'record-only');
                                        resetLoadedLots();
                                    }}
                                >
                                    <option value="deduct">{t('reconciliationDeduct')}</option>
                                    <option value="record-only">{t('reconciliationRecordOnly')}</option>
                                </select>
                            </label>

                            <div className="reconciliation-actions">
                                <button type="button" className="modal-cancel-btn" onClick={loadLots}>
                                    {t('reconciliationLoadLots')}
                                </button>
                                <button type="button" className="modal-cancel-btn" disabled={!lots.length} onClick={selectAllLots}>
                                    {t('reconciliationSelectAll')}
                                </button>
                                <button
                                    type="button"
                                    className="modal-cancel-btn"
                                    disabled={!allocations.length}
                                    onClick={() => {
                                        setAllocations([]);
                                        setDcaSoldQtyInput('');
                                        setMixedOrderConfirmed(false);
                                        setReconciliationPreview(null);
                                    }}
                                >
                                    {t('reconciliationClearSelection')}
                                </button>
                                <button
                                    type="button"
                                    className="modal-cancel-btn"
                                    disabled={!allocations.some((a) => a.buyKind === 'unknown')}
                                    onClick={() => markAllUnknownAs('dca')}
                                >
                                    {t('reconciliationMarkUnknownDca')}
                                </button>
                                <button
                                    type="button"
                                    className="modal-cancel-btn"
                                    disabled={!allocations.some((a) => a.buyKind === 'unknown')}
                                    onClick={() => markAllUnknownAs('manual')}
                                >
                                    {t('reconciliationMarkUnknownManual')}
                                </button>
                            </div>

                            {mode === 'deduct' && selectedSummary.dcaCount > 0 && (
                                <div className="reconciliation-dca-box">
                                    <div className="reconciliation-dca-header">
                                        <strong>{t('reconciliationDcaPoolTitle')}</strong>
                                        <span>
                                            {t('reconciliationDcaPoolSummary')
                                                .replace('{count}', String(selectedSummary.dcaCount))
                                                .replace('{qty}', formatQty(selectedSummary.dcaTotalQty))
                                                .replace('{avg}', formatMoney(selectedSummary.dcaAvgCost))}
                                        </span>
                                    </div>
                                    <label className="reconciliation-field">
                                        {t('reconciliationDcaPoolQty')}
                                        <input
                                            className="modal-input"
                                            type="number"
                                            min="0"
                                            max={selectedSummary.dcaTotalQty}
                                            step="any"
                                            value={effectiveDcaSoldStr}
                                            onChange={e => {
                                                setDcaSoldQtyInput(e.target.value);
                                                setReconciliationPreview(null);
                                            }}
                                        />
                                    </label>
                                    <div className="form-row reconciliation-grid-2">
                                        <label className="reconciliation-field">
                                            {t('reconciliationDcaMethod')}
                                            <select
                                                className="modal-input"
                                                value={dcaAllocationMethod}
                                                onChange={e => {
                                                    setDcaAllocationMethod(e.target.value as DcaAllocationMethod);
                                                    setReconciliationPreview(null);
                                                }}
                                            >
                                                <option value="pro-rata">{t('reconciliationMethodProRata')}</option>
                                                <option value="fifo">{t('reconciliationMethodFifo')}</option>
                                            </select>
                                        </label>
                                        <label className="reconciliation-field">
                                            {t('reconciliationDcaCostMode')}
                                            <select
                                                className="modal-input"
                                                value={dcaCostBasisMode}
                                                onChange={e => {
                                                    setDcaCostBasisMode(e.target.value as DcaCostBasisMode);
                                                    setReconciliationPreview(null);
                                                }}
                                            >
                                                <option value="proportional">{t('reconciliationCostProportional')}</option>
                                                <option value="weighted-average">{t('reconciliationCostWeightedAvg')}</option>
                                            </select>
                                        </label>
                                    </div>
                                </div>
                            )}

                            {lots.length > 0 && (
                                <div className="reconciliation-lots-list">
                                    {lots.map((lot) => {
                                        const allocation = allocations.find((a) => a.assetId === lot.id);
                                        const effectiveDate = getEffectiveLotDate(lot);
                                        const lotDateText = formatLotDate(effectiveDate, t('reconciliationUnknownDate'));
                                        const effectiveKind = allocation?.buyKind ?? lot.buyKind ?? 'unknown';
                                        const showPerLotQty = Boolean(allocation) && (mode === 'record-only' || effectiveKind !== 'dca');
                                        return (
                                            <div className="reconciliation-lot" key={lot.id}>
                                                <label className="reconciliation-lot-check">
                                                    <input
                                                        type="checkbox"
                                                        checked={Boolean(allocation)}
                                                        onChange={e => toggleLot(lot, e.target.checked)}
                                                    />{' '}
                                                    <span>
                                                        {t('reconciliationIncludeLot')} · <strong>{lot.symbol}</strong> · {formatQty(lot.quantity)} @ {formatMoney(lot.cost)} · {lotDateText}
                                                    </span>
                                                </label>
                                                {allocation && (
                                                    <div className="form-row reconciliation-lot-controls">
                                                        {showPerLotQty && (
                                                            <label className="reconciliation-field">
                                                                {t('reconciliationAllocatedQty')}
                                                                <input
                                                                    className="modal-input"
                                                                    type="number"
                                                                    min="0"
                                                                    max={mode === 'deduct' ? lot.quantity : undefined}
                                                                    step="any"
                                                                    value={allocation.quantity || ''}
                                                                    onChange={e =>
                                                                        updateAllocation(lot.id!, {
                                                                            quantity: Number(e.target.value),
                                                                        })
                                                                    }
                                                                />
                                                            </label>
                                                        )}
                                                        <label className="reconciliation-field">
                                                            {t('reconciliationBuyKind')}
                                                            <select
                                                                className="modal-input"
                                                                value={allocation.buyKind}
                                                                onChange={e =>
                                                                    updateAllocation(lot.id!, {
                                                                        buyKind: e.target.value as BuyKind,
                                                                    })
                                                                }
                                                            >
                                                                <option value="unknown">{t('reconciliationUnknown')}</option>
                                                                <option value="manual">{t('reconciliationManual')}</option>
                                                                <option value="dca">{t('reconciliationDca')}</option>
                                                            </select>
                                                        </label>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {isMixedSale && (
                                <label className="reconciliation-mixed-confirm">
                                    <input
                                        type="checkbox"
                                        checked={mixedOrderConfirmed}
                                        onChange={e => {
                                            setMixedOrderConfirmed(e.target.checked);
                                            setReconciliationPreview(null);
                                        }}
                                    />{' '}
                                    <span>{t('reconciliationMixedConfirm')}</span>
                                </label>
                            )}

                            <div className="form-row reconciliation-grid-2">
                                <label className="reconciliation-field">
                                    {t('reconciliationSaleBasis')} *
                                    <input
                                        className="modal-input"
                                        type="number"
                                        min="0"
                                        step="any"
                                        value={confirmedBasis}
                                        onChange={e => {
                                            setConfirmedBasis(e.target.value);
                                            setReconciliationPreview(null);
                                        }}
                                    />
                                </label>
                                <label className="reconciliation-field">
                                    {t('reconciliationRemainingBasis')}
                                    <input
                                        className="modal-input"
                                        type="number"
                                        min="0"
                                        step="any"
                                        value={remainingBasis}
                                        onChange={e => {
                                            setRemainingBasis(e.target.value);
                                            setReconciliationPreview(null);
                                        }}
                                    />
                                </label>
                            </div>

                            <label className="reconciliation-field">
                                {t('reconciliationTax')}
                                <input
                                    className="modal-input"
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={tax}
                                    onChange={e => {
                                        setTax(e.target.value);
                                        setReconciliationPreview(null);
                                    }}
                                />
                            </label>

                            <button
                                type="button"
                                className="modal-cancel-btn reconciliation-preview-btn"
                                disabled={!lots.length}
                                onClick={handleReconciliationPreview}
                            >
                                {t('reconciliationPreview')}
                            </button>

                            {reconciliationPreview && (
                                <div className={`sell-preview reconciliation-summary ${reconciliationPreview.gain >= 0 ? 'gain' : 'loss'}`}>
                                    <strong>{t('reconciliationPreviewResult')}</strong>
                                    <div className="reconciliation-summary-grid">
                                        <span>{t('reconciliationGross')}: {formatMoney(reconciliationPreview.gross)}</span>
                                        <span>{t('feesLabel')}: {formatMoney(reconciliationPreview.fees)} · {t('reconciliationTax')}: {formatMoney(reconciliationPreview.tax)}</span>
                                        <span>{t('reconciliationEstimatedBasis')}: {formatMoney(reconciliationPreview.estimatedBasis)}</span>
                                        <span>
                                            {t('reconciliationSaleBasis')}: {formatMoney(reconciliationPreview.basis)}
                                            {' '}({t('reconciliationBasisDiff')}: {reconciliationPreview.basisDifference >= 0 ? '+' : ''}{formatMoney(reconciliationPreview.basisDifference)})
                                        </span>
                                        <span>
                                            {t('realizedPreview')} {reconciliationPreview.gain >= 0 ? '+' : ''}{formatMoney(reconciliationPreview.gain)} {reconciliationPreview.market === 'TW' ? 'TWD' : (currency.trim().toUpperCase() || 'USD')}
                                            {reconciliationPreview.realizedGainTWD !== undefined && (
                                                <> (≈ {reconciliationPreview.realizedGainTWD >= 0 ? '+' : ''}{Math.round(reconciliationPreview.realizedGainTWD).toLocaleString()} TWD)</>
                                            )}
                                        </span>
                                        <span>
                                            {t('heldQuantity')}: {formatQty(reconciliationPreview.preSaleQuantity)} → {formatQty(reconciliationPreview.remainingQuantity)}
                                        </span>
                                        <span>
                                            {t('reconciliationRemainingBasis')}: {formatMoney(reconciliationPreview.remainingBasis)} ({t('reconciliationSelectedLotsOnly')})
                                        </span>
                                        <span>
                                            {t('reconciliationAllocationScope')}: {reconciliationPreview.allocations.length}
                                        </span>
                                    </div>
                                    <div className="reconciliation-diff-list">
                                        <p className="reconciliation-diff-title">{t('reconciliationBeforeAfterTitle')}</p>
                                        {reconciliationPreview.allocations.map((a) => (
                                            <div key={a.assetId} className="reconciliation-diff-row">
                                                <span className="diff-date">
                                                    {formatLotDate(a.originalPurchaseDate ?? a.originalPoolAsOfDate, t('reconciliationUnknownDate'))}
                                                </span>
                                                <span className="diff-qty">
                                                    {formatQty(a.originalQuantity)} → {a.newQuantity <= 1e-8 ? t('reconciliationDeletedTag') : formatQty(a.newQuantity)}
                                                </span>
                                                <span className="diff-cost">
                                                    {formatMoney(a.originalCost)} → {a.newQuantity <= 1e-8 ? '—' : formatMoney(a.newCost)}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </section>
                    )}

                    {!reconcile && preview !== null && (
                        <div className={`sell-preview ${preview.gain >= 0 ? 'gain' : 'loss'}`}>
                            <span className="preview-label">{t('realizedPreview')}</span>
                            <span className="preview-value">
                                {preview.gain >= 0 ? '+' : ''}
                                {preview.gain.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                {asset.market !== 'TW' ? ' USD' : ' TWD'}
                            </span>
                            {preview.gainTWD !== undefined && (
                                <span className="preview-twd">
                                    {' '}≈ {preview.gainTWD >= 0 ? '+' : ''}
                                    {preview.gainTWD.toLocaleString(undefined, { maximumFractionDigits: 0 })} TWD
                                    {isBackdated && <span className="approx-label"> ({t('approx')})</span>}
                                </span>
                            )}
                        </div>
                    )}

                    {error && <div className="modal-error">{error}</div>}
                </div>

                <div className="modal-footer">
                    <button className="modal-cancel-btn" onClick={onClose} disabled={isSubmitting}>{t('cancel')}</button>
                    <button
                        className="modal-sell-btn"
                        onClick={handleSubmit}
                        disabled={isSubmitting || !soldQuantity || !sellPrice || (reconcile && !reconciliationPreview)}
                    >
                        {isSubmitting ? t('processing') : (reconcile ? t('reconciliationApply') : t('confirmSell'))}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default SellAssetModal;
