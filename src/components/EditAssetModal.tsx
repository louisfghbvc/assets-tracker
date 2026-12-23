import React, { useState, useEffect } from 'react';
import { X, Save } from 'lucide-react';
import { db, type Asset, type BuyKind } from '../db/database';
import { translations } from '../translations';

interface EditAssetModalProps {
    isOpen: boolean;
    onClose: () => void;
    asset: Asset | null;
    t: (key: keyof typeof translations.en) => string;
}

const EditAssetModal: React.FC<EditAssetModalProps> = ({ isOpen, onClose, asset, t }) => {
    const [quantity, setQuantity] = useState('');
    const [cost, setCost] = useState('');
    const [name, setName] = useState('');
    const [purchaseDate, setPurchaseDate] = useState<number | undefined>(undefined);
    const [buyKind, setBuyKind] = useState<BuyKind>('unknown');
    const [accountId, setAccountId] = useState('');
    const [currency, setCurrency] = useState('');

    useEffect(() => {
        if (asset) {
            setQuantity(asset.quantity.toString());
            setCost(asset.cost.toString());
            setName(asset.name);
            setPurchaseDate(asset.purchaseDate);
            setBuyKind(asset.buyKind ?? 'unknown');
            setAccountId(asset.accountId ?? '');
            setCurrency(asset.currency ?? (asset.market === 'TW' ? 'TWD' : 'USD'));
        }
    }, [asset, isOpen]);

    if (!isOpen || !asset) return null;

    const isSynced = asset.source === 'pionex' || asset.source === 'bitopro';

    const toLocalDateValue = (ts: number) =>
        new Date(ts - new Date(ts).getTimezoneOffset() * 60000).toISOString().slice(0, 10);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!asset.id) return;

        await db.assets.update(asset.id, {
            quantity: isSynced ? asset.quantity : parseFloat(quantity) || 0,
            cost: parseFloat(cost) || 0,
            name: name.trim() || asset.symbol,
            lastUpdated: Date.now(),
            purchaseDate,
            poolAsOfDate: asset.poolAsOfDate,
            buyKind,
            accountId: accountId.trim() || undefined,
            currency: currency.trim().toUpperCase() || undefined,
        });

        onClose();
    };

    return (
        <div className="modal-overlay animate-fade-in" onClick={onClose}>
            <div className="modal-content" onClick={(e) => e.stopPropagation()}>
                <div className="modal-header">
                    <h3>{t('editAsset')} ({asset.symbol})</h3>
                    <button className="close-btn" onClick={onClose}><X size={28} /></button>
                </div>

                <form onSubmit={handleSubmit} className="asset-form">
                    <div className="form-group">
                        <label>{t('assetDisplayName')}</label>
                        <input
                            type="text"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            placeholder={asset.symbol}
                        />
                    </div>

                    <div className="form-row">
                        <div className="form-group">
                            <label>{t('quantity')}</label>
                            <input
                                type="number"
                                step="any"
                                value={quantity}
                                onChange={(e) => setQuantity(e.target.value)}
                                disabled={isSynced}
                                className={isSynced ? 'disabled-input' : ''}
                            />
                            {isSynced && <p className="tip-small">{t('quantityReadOnly')}</p>}
                        </div>
                        <div className="form-group">
                            <label>{t('averageCost')}</label>
                            <input
                                type="number"
                                step="any"
                                value={cost}
                                onChange={(e) => setCost(e.target.value)}
                                required
                            />
                        </div>
                    </div>

                    <div className="form-group">
                        <label>{t('purchaseDate')}</label>
                        <input
                            type="date"
                            value={purchaseDate !== undefined ? toLocalDateValue(purchaseDate) : ''}
                            onChange={(e) => { if (!e.target.value) { setPurchaseDate(undefined); return; } const [y, m, d] = e.target.value.split('-').map(Number); setPurchaseDate(new Date(y, m - 1, d).getTime()); }}
                        />
                    </div>

                    <div className="form-row reconciliation-meta-row">
                        <div className="form-group">
                            <label>{t('reconciliationBuyKind')}</label>
                            <select value={buyKind} onChange={(e) => setBuyKind(e.target.value as BuyKind)}>
                                <option value="unknown">{t('reconciliationUnknown')}</option>
                                <option value="manual">{t('reconciliationManual')}</option>
                                <option value="dca">{t('reconciliationDca')}</option>
                            </select>
                        </div>
                        <div className="form-group">
                            <label>{t('reconciliationAccount')}</label>
                            <input
                                type="text"
                                value={accountId}
                                onChange={(e) => setAccountId(e.target.value)}
                                placeholder="e.g. main"
                            />
                        </div>
                        <div className="form-group">
                            <label>{t('reconciliationCurrency')}</label>
                            <input
                                type="text"
                                value={currency}
                                onChange={(e) => setCurrency(e.target.value)}
                                placeholder="TWD / USD"
                            />
                        </div>
                    </div>

                    <button type="submit" className="submit-btn" style={{ background: 'var(--primary)' }}>
                        <Save size={24} />
                        <span>{t('saveChanges')}</span>
                    </button>
                </form>
            </div>
        </div>
    );
};

export default EditAssetModal;
