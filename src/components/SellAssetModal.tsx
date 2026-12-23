import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X } from 'lucide-react';
import DatePickerInput from './DatePickerInput';
import { db, type Asset, type DcaAllocationMethod, type DcaCostBasisMode } from '../db/database';
import { sellAsset, ValidationError } from '../services/portfolio';
import {
    applyReconciliation,
    getEffectiveLotDate,
    isLotEligibleOnSellDate,
    previewReconciliation,
    ReconciliationError,
    type ReconciliationInput,
    type ReconciliationPreview,
} from '../services/reconciliation';
import { translations, Language } from '../translations';

interface SellAssetModalProps {
    isOpen: boolean;
    onClose: () => void;
    asset: Asset | null;
    defaultScope?: 'single' | 'all';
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
    defaultScope = 'single',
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

    const [allSymbolLots, setAllSymbolLots] = useState<Asset[]>([]);
    const [sellScope, setSellScope] = useState<'single' | 'all'>(defaultScope);

    // Optional advanced overrides (collapsed by default)
    const [tax, setTax] = useState('');
    const [confirmedBasis, setConfirmedBasis] = useState('');
    const [remainingBasis, setRemainingBasis] = useState('');
    const [reference, setReference] = useState('');
    const [dcaAllocationMethod, setDcaAllocationMethod] = useState<DcaAllocationMethod>('pro-rata');
    const [dcaCostBasisMode, setDcaCostBasisMode] = useState<DcaCostBasisMode>('proportional');
    const [exchangeRateInput, setExchangeRateInput] = useState('');
    const [recordOnly, setRecordOnly] = useState(false);
    const [isAdvancedOpen, setIsAdvancedOpen] = useState(false);
    const exchangeRateRef = useRef(currentExchangeRate);
    exchangeRateRef.current = currentExchangeRate;

    const today = new Date().toLocaleDateString('sv');

    useEffect(() => {
        if (!isOpen || !asset) return;
        setSoldQuantity('');
        setSellPrice(asset.currentPrice ? String(asset.currentPrice) : '');
        setSellDateStr(today);
        setFees('');
        setError(null);
        setIsSubmitting(false);
        setAllSymbolLots([]);
        setSellScope('single');
        setTax('');
        setConfirmedBasis('');
        setRemainingBasis('');
        setReference('');
        setDcaAllocationMethod('pro-rata');
        setDcaCostBasisMode('proportional');
        setExchangeRateInput(asset.market !== 'TW' && exchangeRateRef.current > 0 ? String(exchangeRateRef.current) : '');
        setRecordOnly(false);
        setIsAdvancedOpen(false);

        let cancelled = false;
        const loadSymbolLots = async () => {
            try {
                if (!db?.assets?.toArray) return;
                const all = await db.assets.toArray();
                if (cancelled) return;
                const matching = all
                    .filter((l) => l.symbol === asset.symbol && l.market === asset.market && l.quantity > 0)
                    .sort((a, b) => (getEffectiveLotDate(a) ?? 0) - (getEffectiveLotDate(b) ?? 0) || (a.id ?? 0) - (b.id ?? 0));
                setAllSymbolLots(matching);
                if (defaultScope === 'all' && matching.length > 1) {
                    setSellScope('all');
                }
            } catch {
                // Gracefully stay in single-asset mode if IndexedDB is unavailable
            }
        };
        void loadSymbolLots();
        return () => {
            cancelled = true;
        };
    }, [isOpen, asset, defaultScope]);

    const sellDateMs = useMemo(() => parseLocalDateInput(sellDateStr || today), [sellDateStr, today]);

    const { eligibleLots, laterLots, eligibleTotalQty, eligibleTotalBasis, eligibleAvgCost } = useMemo(() => {
        const eligible: Asset[] = [];
        const later: Asset[] = [];
        for (const lot of allSymbolLots) {
            const lotDate = getEffectiveLotDate(lot);
            if (recordOnly || lotDate === undefined || isLotEligibleOnSellDate(lotDate, sellDateMs)) {
                eligible.push(lot);
            } else {
                later.push(lot);
            }
        }
        const totalQty = eligible.reduce((sum, l) => sum + l.quantity, 0);
        const totalBasis = eligible.reduce((sum, l) => sum + l.quantity * l.cost, 0);
        const avgCost = totalQty > 0 ? totalBasis / totalQty : 0;
        return {
            eligibleLots: eligible,
            laterLots: later,
            eligibleTotalQty: totalQty,
            eligibleTotalBasis: totalBasis,
            eligibleAvgCost: avgCost,
        };
    }, [allSymbolLots, sellDateMs, recordOnly]);

    const laterQty = useMemo(() => laterLots.reduce((sum, l) => sum + l.quantity, 0), [laterLots]);
    const isAllScope = sellScope === 'all' && allSymbolLots.length > 1;
    const maxQty = isAllScope ? (recordOnly ? undefined : eligibleTotalQty) : asset?.quantity;
    const heldQtyDisplay = isAllScope ? eligibleTotalQty : (asset?.quantity ?? 0);

    const buildReconciliationInput = (refValue: string): ReconciliationInput | null => {
        if (!asset || eligibleLots.length === 0) return null;
        const qty = parseFloat(soldQuantity);
        const price = parseFloat(sellPrice);
        if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) return null;

        const cleanCurrency = asset.currency?.trim().toUpperCase() || (asset.market === 'TW' ? 'TWD' : 'USD');
        const cleanAccount = asset.accountId?.trim() || 'default';
        const parsedFees = fees.trim() === '' ? 0 : Number(fees);
        const parsedTax = tax.trim() === '' ? 0 : Number(tax);
        const parsedConfirmedBasis = confirmedBasis.trim() === '' ? undefined : Number(confirmedBasis);
        const parsedRemainingBasis = remainingBasis.trim() === '' ? undefined : Number(remainingBasis);
        const parsedRate = asset.market !== 'TW'
            ? (exchangeRateInput.trim() !== '' ? Number(exchangeRateInput) : (currentExchangeRate > 0 ? currentExchangeRate : undefined))
            : undefined;

        return {
            reference: refValue,
            mode: recordOnly ? 'record-only' : 'deduct',
            accountId: cleanAccount,
            currency: cleanCurrency,
            sellDate: sellDateMs,
            soldQuantity: qty,
            sellPrice: price,
            fees: parsedFees,
            tax: parsedTax,
            confirmedBasis: parsedConfirmedBasis,
            remainingBasis: parsedRemainingBasis,
            exchangeRateAtSale: parsedRate,
            dcaSoldQuantity: recordOnly ? undefined : qty,
            dcaAllocationMethod,
            dcaCostBasisMode,
            allowUndatedLots: true,
            allowFlexibleAccount: true,
            allocations: eligibleLots.map((lot) => ({
                assetId: lot.id!,
                quantity: recordOnly ? qty : 0,
                buyKind: 'dca',
                accountId: cleanAccount,
                currency: cleanCurrency,
            })),
        };
    };

    const crossLotState = useMemo<{ preview: ReconciliationPreview | null; error: string | null }>(() => {
        if (!isAllScope || !asset) return { preview: null, error: null };
        const qty = parseFloat(soldQuantity);
        const price = parseFloat(sellPrice);
        if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price <= 0) {
            return { preview: null, error: null };
        }
        const input = buildReconciliationInput(reference.trim() || '__preview__');
        if (!input) return { preview: null, error: null };
        try {
            return { preview: previewReconciliation(eligibleLots, input), error: null };
        } catch (e) {
            return { preview: null, error: e instanceof Error ? e.message : t('sellFailedError') };
        }
    }, [
        isAllScope,
        asset,
        eligibleLots,
        soldQuantity,
        sellPrice,
        fees,
        tax,
        confirmedBasis,
        remainingBasis,
        reference,
        dcaAllocationMethod,
        dcaCostBasisMode,
        exchangeRateInput,
        currentExchangeRate,
        recordOnly,
        sellDateMs,
    ]);

    const singlePreview = useMemo(() => {
        if (isAllScope || !asset) return null;
        const qty = parseFloat(soldQuantity);
        const price = parseFloat(sellPrice);
        const feesNum = parseFloat(fees) || 0;
        if (isNaN(qty) || isNaN(price) || qty <= 0 || price <= 0) return null;
        const gain = (price - asset.cost) * qty - feesNum;
        let gainTWD: number | undefined;
        if (asset.market !== 'TW') gainTWD = gain * currentExchangeRate;
        return { gain, gainTWD };
    }, [isAllScope, soldQuantity, sellPrice, fees, asset, currentExchangeRate]);

    const isBackdated = sellDateStr !== today;

    if (!isOpen || !asset) return null;

    const handleSubmit = async () => {
        if (isSubmitting) return;
        setError(null);

        const qty = parseFloat(soldQuantity);
        const price = parseFloat(sellPrice);
        const feesNum = fees ? parseFloat(fees) : undefined;

        if (isNaN(qty) || qty <= 0) { setError(t('invalidQtyError')); return; }
        if (!isAllScope && qty > asset.quantity) { setError(t('exceedsHoldingsError')); return; }
        if (isNaN(price) || price <= 0) { setError(t('invalidSellPriceError')); return; }
        if (feesNum !== undefined && isNaN(feesNum)) { setError(t('invalidFeesError')); return; }

        setIsSubmitting(true);
        try {
            if (isAllScope) {
                const submitRef = reference.trim() || `sell-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                const submitInput = buildReconciliationInput(submitRef);
                if (!submitInput) {
                    throw new ReconciliationError(t('invalidQtyError'));
                }
                const freshPreview = previewReconciliation(eligibleLots, submitInput);
                await applyReconciliation(submitInput, freshPreview.fingerprint);
                onSold?.();
                onClose();
                return;
            }
            await sellAsset({
                assetId: asset.id!,
                soldQuantity: qty,
                sellPrice: price,
                sellDate: sellDateMs,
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

    const unitLabel = asset.market === 'TW' ? 'TWD' : (asset.currency?.toUpperCase() || 'USD');
    const displayError = error || (isAllScope ? crossLotState.error : null);

    return (
        <div className="modal-overlay" onClick={onClose}>
            <div className="modal-content" onClick={e => e.stopPropagation()}>
                <div className="modal-header">
                    <h2>{t('soldAction')} {asset.symbol}</h2>
                    <button className="modal-close-btn" onClick={onClose}><X size={20} /></button>
                </div>

                <div className="modal-body">
                    {allSymbolLots.length > 1 && (
                        <div className="sell-scope-tabs" role="tablist">
                            <button
                                type="button"
                                role="tab"
                                aria-selected={sellScope === 'all'}
                                className={`sell-scope-tab ${sellScope === 'all' ? 'active' : ''}`}
                                onClick={() => {
                                    setSellScope('all');
                                    setError(null);
                                }}
                            >
                                {t('sellScopeAll').replace('{qty}', formatQty(eligibleTotalQty))}
                            </button>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={sellScope === 'single'}
                                className={`sell-scope-tab ${sellScope === 'single' ? 'active' : ''}`}
                                onClick={() => {
                                    setSellScope('single');
                                    setError(null);
                                }}
                            >
                                {t('sellScopeSingle').replace('{qty}', formatQty(asset.quantity))}
                            </button>
                        </div>
                    )}

                    <div className="form-group">
                        <label>{t('heldQuantity')}</label>
                        <div className="readonly-value">{formatQty(heldQtyDisplay)}</div>
                        {isAllScope && (
                            <p className="sell-eligible-banner">
                                {t('sellEligibleSummary')
                                    .replace('{count}', String(eligibleLots.length))
                                    .replace('{avg}', formatMoney(eligibleAvgCost))}
                                {laterLots.length > 0 && !recordOnly && (
                                    <>
                                        {' · '}
                                        {t('sellLaterLotsNotice')
                                            .replace('{count}', String(laterLots.length))
                                            .replace('{qty}', formatQty(laterQty))}
                                    </>
                                )}
                            </p>
                        )}
                    </div>

                    <div className="form-group">
                        <label>{t('sellQuantity')} *</label>
                        <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            max={maxQty}
                            step="any"
                            value={soldQuantity}
                            onChange={e => { setSoldQuantity(e.target.value); setError(null); }}
                            placeholder={maxQty !== undefined ? `Max ${formatQty(maxQty)}` : ''}
                            className="modal-input"
                        />
                    </div>

                    <div className="form-group">
                        <label>{t('sellPriceLabel')} *</label>
                        <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            value={sellPrice}
                            onChange={e => { setSellPrice(e.target.value); setError(null); }}
                            placeholder={t('pricePerUnit')}
                            className="modal-input"
                        />
                    </div>

                    <div className="form-group">
                        <label>{t('sellDateLabel')} *</label>
                        <DatePickerInput
                            value={sellDateStr}
                            onChange={v => { setSellDateStr(v); setError(null); }}
                            language={language}
                            className="modal-input"
                            ariaLabel={t('sellDateLabel')}
                        />
                    </div>

                    <div className="form-group">
                        <label>{t('feesLabel')}</label>
                        <input
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            value={fees}
                            onChange={e => { setFees(e.target.value); setError(null); }}
                            placeholder="0"
                            className="modal-input"
                        />
                    </div>

                    {!isAllScope && singlePreview !== null && (
                        <div className={`sell-preview ${singlePreview.gain >= 0 ? 'gain' : 'loss'}`}>
                            <span className="preview-label">{t('realizedPreview')}</span>
                            <span className="preview-value">
                                {singlePreview.gain >= 0 ? '+' : ''}
                                {singlePreview.gain.toLocaleString(undefined, { maximumFractionDigits: 2 })}
                                {' '}{unitLabel}
                            </span>
                            {singlePreview.gainTWD !== undefined && (
                                <span className="preview-twd">
                                    {' '}≈ {singlePreview.gainTWD >= 0 ? '+' : ''}
                                    {singlePreview.gainTWD.toLocaleString(undefined, { maximumFractionDigits: 0 })} TWD
                                    {isBackdated && <span className="approx-label"> ({t('approx')})</span>}
                                </span>
                            )}
                        </div>
                    )}

                    {isAllScope && crossLotState.preview && (
                        <div className={`sell-preview reconciliation-summary ${crossLotState.preview.gain >= 0 ? 'gain' : 'loss'}`}>
                            <div className="reconciliation-summary-main">
                                <span className="preview-label">{t('realizedPreview')}</span>
                                <span className="preview-value">
                                    {crossLotState.preview.gain >= 0 ? '+' : ''}
                                    {formatMoney(crossLotState.preview.gain)} {unitLabel}
                                    {crossLotState.preview.realizedGainTWD !== undefined && (
                                        <span className="preview-twd">
                                            {' '}≈ {crossLotState.preview.realizedGainTWD >= 0 ? '+' : ''}
                                            {Math.round(crossLotState.preview.realizedGainTWD).toLocaleString()} TWD
                                        </span>
                                    )}
                                </span>
                            </div>
                            <div className="reconciliation-summary-grid">
                                <span>
                                    {recordOnly
                                        ? t('reconciliationRecordOnly')
                                        : t('sellDeductSummary')
                                            .replace('{before}', formatQty(crossLotState.preview.preSaleQuantity))
                                            .replace('{after}', formatQty(crossLotState.preview.remainingQuantity))
                                            .replace('{count}', String(crossLotState.preview.allocations.filter(a => a.newQuantity > 1e-8).length))}
                                </span>
                                <span>
                                    {confirmedBasis.trim() !== ''
                                        ? `${t('reconciliationSaleBasis')}: $${formatMoney(crossLotState.preview.basis)}`
                                        : `${t('sellAvgCostLabel')}: $${formatMoney(crossLotState.preview.basis / crossLotState.preview.quantity)}`}
                                    {!recordOnly && ` · ${t('reconciliationRemainingBasis')}: $${formatMoney(crossLotState.preview.remainingBasis)}`}
                                </span>
                            </div>
                        </div>
                    )}

                    {isAllScope && (
                        <details
                            className="sell-advanced-details"
                            onToggle={e => setIsAdvancedOpen(e.currentTarget.open)}
                        >
                            <summary>{t('sellAdvancedToggle')}</summary>
                            <div className="sell-advanced-body">
                                <div className="form-row reconciliation-grid-2">
                                    <label className="reconciliation-field">
                                        {t('reconciliationSaleBasis')}
                                        <input
                                            className="modal-input"
                                            type="number"
                                            inputMode="decimal"
                                            min="0"
                                            step="any"
                                            value={confirmedBasis}
                                            onChange={e => { setConfirmedBasis(e.target.value); setError(null); }}
                                            placeholder={eligibleTotalBasis > 0 ? formatMoney(eligibleAvgCost * (Number(soldQuantity) || 0)) : ''}
                                        />
                                    </label>
                                    <label className="reconciliation-field">
                                        {t('reconciliationRemainingBasis')}
                                        <input
                                            className="modal-input"
                                            type="number"
                                            inputMode="decimal"
                                            min="0"
                                            step="any"
                                            value={remainingBasis}
                                            onChange={e => { setRemainingBasis(e.target.value); setError(null); }}
                                        />
                                    </label>
                                </div>

                                <div className="form-row reconciliation-grid-2">
                                    <label className="reconciliation-field">
                                        {t('reconciliationTax')}
                                        <input
                                            className="modal-input"
                                            type="number"
                                            inputMode="decimal"
                                            min="0"
                                            step="any"
                                            value={tax}
                                            onChange={e => { setTax(e.target.value); setError(null); }}
                                            placeholder="0"
                                        />
                                    </label>
                                    <label className="reconciliation-field">
                                        {t('sellOptionalReference')}
                                        <input
                                            className="modal-input"
                                            type="text"
                                            value={reference}
                                            onChange={e => { setReference(e.target.value); setError(null); }}
                                        />
                                    </label>
                                </div>

                                {asset.market !== 'TW' && (
                                    <label className="reconciliation-field">
                                        {t('reconciliationExchangeRate')}
                                        <input
                                            className="modal-input"
                                            type="number"
                                            inputMode="decimal"
                                            min="0"
                                            step="any"
                                            value={exchangeRateInput}
                                            onChange={e => { setExchangeRateInput(e.target.value); setError(null); }}
                                        />
                                    </label>
                                )}

                                <div className="form-row reconciliation-grid-2">
                                    <label className="reconciliation-field">
                                        {t('reconciliationDcaMethod')}
                                        <select
                                            className="modal-input"
                                            value={dcaAllocationMethod}
                                            onChange={e => { setDcaAllocationMethod(e.target.value as DcaAllocationMethod); setError(null); }}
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
                                            onChange={e => { setDcaCostBasisMode(e.target.value as DcaCostBasisMode); setError(null); }}
                                        >
                                            <option value="proportional">{t('reconciliationCostProportional')}</option>
                                            <option value="weighted-average">{t('reconciliationCostWeightedAvg')}</option>
                                        </select>
                                    </label>
                                </div>

                                <label className="reconciliation-toggle">
                                    <input
                                        type="checkbox"
                                        checked={recordOnly}
                                        onChange={e => { setRecordOnly(e.target.checked); setError(null); }}
                                    />{' '}
                                    <span>{t('sellRecordOnlyCheckbox')}</span>
                                </label>

                                {isAdvancedOpen && crossLotState.preview && (
                                    <div className="reconciliation-diff-list">
                                        <p className="reconciliation-diff-title">
                                            {t('reconciliationBeforeAfterTitle')}
                                            {' · '}
                                            {t('reconciliationBasisDiff')}: {crossLotState.preview.basisDifference >= 0 ? '+' : ''}{formatMoney(crossLotState.preview.basisDifference)}
                                        </p>
                                        {crossLotState.preview.allocations.map((a) => (
                                            <div key={a.assetId} className="reconciliation-diff-row">
                                                <span>{formatLotDate(a.originalPurchaseDate ?? a.originalPoolAsOfDate, t('reconciliationUnknownDate'))}</span>
                                                <span>{formatQty(a.originalQuantity)} → {a.newQuantity <= 1e-8 ? t('reconciliationDeletedTag') : formatQty(a.newQuantity)}</span>
                                                <span>{formatMoney(a.originalCost)} → {a.newQuantity <= 1e-8 ? '—' : formatMoney(a.newCost)}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </details>
                    )}

                    {displayError && <div className="modal-error">{displayError}</div>}
                </div>

                <div className="modal-footer">
                    <button className="modal-cancel-btn" onClick={onClose} disabled={isSubmitting}>{t('cancel')}</button>
                    <button
                        className="modal-sell-btn"
                        onClick={handleSubmit}
                        disabled={isSubmitting || !soldQuantity || !sellPrice || (isAllScope && Boolean(crossLotState.error))}
                    >
                        {isSubmitting ? t('processing') : t('confirmSell')}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default SellAssetModal;
