import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SellAssetModal from '../SellAssetModal';
import { db } from '../../db/database';
import { sellAsset } from '../../services/portfolio';
import { ReconciliationError } from '../../services/reconciliation';

const mocks = vi.hoisted(() => {
    const rows: any[] = [];
    const records: any[] = [];
    return {
        rows,
        records,
        addSpy: vi.fn(async (record: any) => {
            records.push(record);
        }),
    };
});

vi.mock('../../db/database', () => ({
    db: {
        assets: {
            toArray: vi.fn(async () => mocks.rows),
            get: vi.fn(async (id: number) => mocks.rows.find((row) => row.id === id)),
            update: vi.fn(async (id: number, changes: any) => {
                const idx = mocks.rows.findIndex((row) => row.id === id);
                if (idx >= 0) mocks.rows[idx] = { ...mocks.rows[idx], ...changes };
                return 1;
            }),
            delete: vi.fn(async (id: number) => {
                const idx = mocks.rows.findIndex((row) => row.id === id);
                if (idx >= 0) mocks.rows.splice(idx, 1);
                return 1;
            }),
        },
        sellRecords: {
            where: vi.fn(() => ({
                equals: vi.fn(() => ({
                    count: vi.fn(async () => 0),
                    filter: vi.fn(() => ({ first: vi.fn(async () => undefined) })),
                })),
            })),
            add: mocks.addSpy,
        },
        transaction: async (...args: any[]) => {
            const snapshot = mocks.rows.map((r) => ({ ...r }));
            try {
                return await args[args.length - 1]();
            } catch (e) {
                mocks.rows.splice(0, mocks.rows.length, ...snapshot);
                throw e;
            }
        },
    },
}));

vi.mock('../../services/portfolio', () => ({
    sellAsset: vi.fn(),
    ValidationError: class extends Error {},
}));

function seed29Lots() {
    const qtyPattern = [
        8, 8, 8, 8, 8, 9, 8,
        6, 6, 2, 2, 2, 2, 2, 2, 2, 2,
        2, 2, 2, 2, 2, 1, 1, 2, 1, 1, 2,
    ];
    const targetPreSaleBasis = 132311;
    const baseCost = Math.floor(targetPreSaleBasis / 103);
    const remainder = targetPreSaleBasis - baseCost * 103;
    const lots: any[] = qtyPattern.map((qty, idx) => ({
        id: idx + 1,
        recordId: `lot-${idx + 1}`,
        symbol: '2330.TW',
        name: 'Synthetic Semi',
        type: 'stock' as const,
        market: 'TW' as const,
        quantity: qty,
        cost: idx === 0 ? baseCost + remainder / qty : baseCost,
        currentPrice: 1450,
        lastUpdated: 1,
        source: 'manual' as const,
        purchaseDate: new Date(2024, 5 + idx, 25).getTime(),
        buyKind: 'unknown' as const,
        accountId: 'main',
        currency: 'TWD',
    }));
    lots.push({
        id: 29,
        recordId: 'lot-29',
        symbol: '2330.TW',
        name: 'Synthetic Semi',
        type: 'stock' as const,
        market: 'TW' as const,
        quantity: 2,
        cost: 2104,
        currentPrice: 1450,
        lastUpdated: 1,
        source: 'manual' as const,
        purchaseDate: new Date(2026, 10, 25).getTime(),
        buyKind: 'dca' as const,
        accountId: 'main',
        currency: 'TWD',
    });
    return lots;
}

describe('Simplified cross-lot SellAssetModal (Potato Mode)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.rows.splice(0, mocks.rows.length, ...seed29Lots());
        mocks.records.length = 0;
        vi.mocked(db.assets.toArray).mockImplementation((async () => mocks.rows) as any);
    });

    it('sells across 28 eligible lots in one click without reference or manual lot loading', async () => {
        render(
            <SellAssetModal
                isOpen
                onClose={vi.fn()}
                asset={mocks.rows[0]}
                defaultScope="all"
                currentExchangeRate={32}
                language="zh"
            />,
        );

        await waitFor(() => expect(screen.getByText(/整檔（105 股）/)).toBeInTheDocument());

        const dateInput = screen.getByDisplayValue(/^\d{4}-\d{2}-\d{2}$/);
        fireEvent.change(dateInput, { target: { value: '2026-11-23' } });

        await waitFor(() => expect(screen.getByText(/自動從 28 筆可賣批次扣股/)).toBeInTheDocument());
        expect(screen.getByText(/另有 1 筆（2 股）晚於賣出日，不受影響/)).toBeInTheDocument();

        // Fill only quantity (price is already pre-filled with 1450)
        fireEvent.change(screen.getByPlaceholderText('Max 103'), { target: { value: '10' } });

        // Live preview shows immediately without clicking any Preview button
        await waitFor(() => expect(screen.getByText(/扣股：103 → 剩 93 股/)).toBeInTheDocument());

        // Advanced details stay collapsed by default
        const advancedDetails = document.querySelector('details.sell-advanced-details');
        expect(advancedDetails).not.toHaveAttribute('open');

        fireEvent.click(screen.getByRole('button', { name: '確認賣出' }));
        await waitFor(() => expect(mocks.records).toHaveLength(1));

        expect(mocks.records[0].soldQuantity).toBe(10);
        expect(mocks.rows.reduce((s, r) => s + r.quantity, 0)).toBe(95);
        expect(mocks.rows.filter((r) => r.recordId !== 'lot-29').length).toBe(28);
    });

    it('allows optional exact broker overrides inside collapsed advanced section', async () => {
        render(
            <SellAssetModal
                isOpen
                onClose={vi.fn()}
                asset={mocks.rows[0]}
                defaultScope="all"
                currentExchangeRate={32}
                language="zh"
            />,
        );

        await waitFor(() => expect(screen.getByText(/整檔（/)).toBeInTheDocument());
        fireEvent.change(screen.getByDisplayValue(/^\d{4}-\d{2}-\d{2}$/), { target: { value: '2026-11-23' } });
        await waitFor(() => expect(screen.getByText(/自動從 28 筆可賣批次扣股/)).toBeInTheDocument());

        fireEvent.change(screen.getByPlaceholderText('Max 103'), { target: { value: '10' } });
        fireEvent.click(screen.getByText('進階微調（選填）'));

        fireEvent.change(screen.getByLabelText('券商認列賣出成本'), { target: { value: '12845' } });
        fireEvent.change(screen.getByLabelText('券商剩餘成本（選填）'), { target: { value: '119466' } });
        fireEvent.change(screen.getByLabelText('交易稅'), { target: { value: '43' } });

        fireEvent.click(screen.getByRole('button', { name: '確認賣出' }));
        await waitFor(() => expect(mocks.records).toHaveLength(1));

        const totalCostAfter = mocks.rows.reduce((s, r) => s + r.quantity * r.cost, 0);
        expect(totalCostAfter).toBeCloseTo(123674, 4);
    });

    it('switches to single-lot mode and calls sellAsset, and surfaces ReconciliationError', async () => {
        render(
            <SellAssetModal
                isOpen
                onClose={vi.fn()}
                asset={mocks.rows[0]}
                defaultScope="all"
                currentExchangeRate={32}
                language="zh"
            />,
        );

        await waitFor(() => expect(screen.getByText(/單筆（/)).toBeInTheDocument());
        fireEvent.change(screen.getByDisplayValue(/^\d{4}-\d{2}-\d{2}$/), { target: { value: '2026-11-23' } });
        fireEvent.change(screen.getByPlaceholderText('Max 103'), { target: { value: '10' } });

        mocks.addSpy.mockRejectedValueOnce(new ReconciliationError('此交易參考編號已存在，避免重複入帳'));
        fireEvent.click(screen.getByRole('button', { name: '確認賣出' }));
        await waitFor(() => expect(screen.getByText('此交易參考編號已存在，避免重複入帳')).toBeInTheDocument());

        vi.mocked(sellAsset).mockResolvedValueOnce({} as any);
        fireEvent.click(screen.getByRole('tab', { name: /單筆（/ }));
        fireEvent.change(screen.getByPlaceholderText('Max 8'), { target: { value: '2' } });
        fireEvent.click(screen.getByRole('button', { name: '確認賣出' }));
        await waitFor(() => expect(sellAsset).toHaveBeenCalledWith(expect.objectContaining({ assetId: 1, soldQuantity: 2 })));
    });

    it('does not reset user-entered fields when currentExchangeRate updates while open', async () => {
        const { rerender } = render(
            <SellAssetModal
                isOpen
                onClose={vi.fn()}
                asset={mocks.rows[0]}
                defaultScope="all"
                currentExchangeRate={32}
                language="zh"
            />,
        );

        await waitFor(() => expect(screen.getByText(/整檔（105 股）/)).toBeInTheDocument());

        const qtyInput = screen.getByPlaceholderText('Max 105') as HTMLInputElement;
        const priceInput = screen.getByPlaceholderText('每單位價格') as HTMLInputElement;
        const dateInput = screen.getByDisplayValue(/^\d{4}-\d{2}-\d{2}$/) as HTMLInputElement;
        const feesInput = screen.getAllByPlaceholderText('0')[0] as HTMLInputElement;

        fireEvent.change(qtyInput, { target: { value: '10' } });
        fireEvent.change(priceInput, { target: { value: '2010' } });
        fireEvent.change(dateInput, { target: { value: '2026-11-23' } });
        fireEvent.change(feesInput, { target: { value: '8' } });

        rerender(
            <SellAssetModal
                isOpen
                onClose={vi.fn()}
                asset={mocks.rows[0]}
                defaultScope="all"
                currentExchangeRate={32.45}
                language="zh"
            />,
        );

        expect((screen.getByPlaceholderText('Max 103') as HTMLInputElement).value).toBe('10');
        expect((screen.getByPlaceholderText('每單位價格') as HTMLInputElement).value).toBe('2010');
        expect((screen.getByDisplayValue('2026-11-23') as HTMLInputElement).value).toBe('2026-11-23');
        expect((screen.getAllByPlaceholderText('0')[0] as HTMLInputElement).value).toBe('8');
    });

    it('lazy-renders lot diff rows only after advanced details is opened', async () => {
        render(
            <SellAssetModal
                isOpen
                onClose={vi.fn()}
                asset={mocks.rows[0]}
                defaultScope="all"
                currentExchangeRate={32}
                language="zh"
            />,
        );

        await waitFor(() => expect(screen.getByText(/整檔（105 股）/)).toBeInTheDocument());
        fireEvent.change(screen.getByDisplayValue(/^\d{4}-\d{2}-\d{2}$/), { target: { value: '2026-11-23' } });
        fireEvent.change(screen.getByPlaceholderText('Max 103'), { target: { value: '10' } });

        await waitFor(() => expect(screen.getByText(/扣股：103 → 剩 93 股/)).toBeInTheDocument());
        expect(document.querySelectorAll('.reconciliation-diff-row')).toHaveLength(0);

        const details = document.querySelector('details.sell-advanced-details') as HTMLDetailsElement;
        details.open = true;
        fireEvent(details, new Event('toggle'));

        await waitFor(() => expect(document.querySelectorAll('.reconciliation-diff-row')).toHaveLength(28));
    });
});
