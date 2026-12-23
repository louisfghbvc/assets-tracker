import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SellAssetModal from '../SellAssetModal';
import { db } from '../../db/database';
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
                const target = mocks.rows.find((row) => row.id === id);
                if (target) Object.assign(target, changes);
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
        transaction: async (...args: any[]) => args[args.length - 1](),
    },
}));

vi.mock('../../services/portfolio', () => ({
    sellAsset: vi.fn(),
    ValidationError: class extends Error {},
}));

function seed28Lots() {
    const qtyPattern = [
        8, 8, 8, 8, 8, 9, 8,
        6, 6, 2, 2, 2, 2, 2, 2, 2, 2,
        2, 2, 2, 2, 2, 1, 1, 2, 1, 1, 2,
    ];
    return qtyPattern.map((qty, idx) => ({
        id: idx + 1,
        recordId: `lot-${idx + 1}`,
        symbol: '2330.TW',
        name: 'Synthetic Semi',
        type: 'stock' as const,
        market: 'TW' as const,
        quantity: qty,
        cost: 1284,
        currentPrice: 1450,
        lastUpdated: 1,
        source: 'manual' as const,
        purchaseDate: new Date(2024, 5 + idx, 25).getTime(),
        buyKind: 'unknown' as const,
        accountId: 'main',
        currency: 'TWD',
    }));
}

describe('ReconciliationForm (Scheme 2)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.rows.splice(0, mocks.rows.length, ...seed28Lots());
        mocks.records.length = 0;
        vi.mocked(db.assets.toArray).mockImplementation((async () => mocks.rows) as any);
    });

    it('keeps existing single-asset flow as default and clears stale lots on mode switch', async () => {
        render(
            <SellAssetModal
                isOpen
                onClose={vi.fn()}
                asset={mocks.rows[0]}
                currentExchangeRate={32}
                language="en"
            />,
        );
        const toggle = screen.getByLabelText(/Cross-lot reconciliation/);
        expect(toggle).not.toBeChecked();

        fireEvent.click(toggle);
        fireEvent.click(screen.getByRole('button', { name: 'Load eligible lots' }));
        await waitFor(() => expect(screen.getAllByLabelText(/Include this lot/)).toHaveLength(28));

        const modeSelect = screen.getByLabelText('Reconciliation Mode');
        fireEvent.change(modeSelect, { target: { value: 'record-only' } });
        expect(screen.queryAllByLabelText(/Include this lot/)).toHaveLength(0);
    });

    it('supports 28-lot bulk select, single DCA pool qty input, preview diff, and apply', async () => {
        render(
            <SellAssetModal
                isOpen
                onClose={vi.fn()}
                asset={mocks.rows[0]}
                currentExchangeRate={32}
                language="en"
            />,
        );
        fireEvent.click(screen.getByLabelText(/Cross-lot reconciliation/));
        fireEvent.change(screen.getByPlaceholderText('Max 8'), { target: { value: '10' } });
        fireEvent.change(screen.getByLabelText(/Broker Reference/), { target: { value: 'syn-ref-28' } });
        fireEvent.click(screen.getByRole('button', { name: 'Load eligible lots' }));
        await waitFor(() => expect(screen.getAllByLabelText(/Include this lot/)).toHaveLength(28));

        fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
        fireEvent.click(screen.getByRole('button', { name: 'Mark unknown → DCA' }));

        // Single pool-level DCA qty input (auto-synced to 10, max 103)
        const dcaQtyInput = screen.getByLabelText('Total DCA qty to sell') as HTMLInputElement;
        expect(dcaQtyInput.value).toBe('10');
        expect(dcaQtyInput.max).toBe('103');

        fireEvent.change(screen.getByLabelText(/Confirmed Sale Basis/), { target: { value: '12845' } });
        fireEvent.change(screen.getByLabelText(/Remaining Basis/), { target: { value: '119407' } });

        fireEvent.click(screen.getByRole('button', { name: 'Preview reconciliation' }));
        await waitFor(() => expect(screen.getByText(/Book Estimated Basis/)).toBeInTheDocument());
        expect(screen.getByText(/Variance vs Book/)).toBeInTheDocument();
        expect(screen.getByText(/Per-lot changes/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Apply reconciliation' }));
        await waitFor(() => expect(mocks.records).toHaveLength(1));
        expect(mocks.records[0].soldQuantity).toBe(10);
        // Unmerged surviving lots remain > 20 rows
        expect(mocks.rows.length).toBeGreaterThan(20);
        expect(mocks.rows.reduce((s, r) => s + r.quantity, 0)).toBe(93);
    });

    it('surfaces ReconciliationError messages instead of swallowing them', async () => {
        render(
            <SellAssetModal
                isOpen
                onClose={vi.fn()}
                asset={mocks.rows[0]}
                currentExchangeRate={32}
                language="en"
            />,
        );
        fireEvent.click(screen.getByLabelText(/Cross-lot reconciliation/));
        fireEvent.change(screen.getByPlaceholderText('Max 8'), { target: { value: '10' } });
        fireEvent.change(screen.getByLabelText(/Broker Reference/), { target: { value: 'dup-ref' } });
        fireEvent.click(screen.getByRole('button', { name: 'Load eligible lots' }));
        await waitFor(() => expect(screen.getAllByLabelText(/Include this lot/)).toHaveLength(28));

        fireEvent.click(screen.getByRole('button', { name: 'Select all' }));
        fireEvent.click(screen.getByRole('button', { name: 'Mark unknown → DCA' }));
        fireEvent.change(screen.getByLabelText(/Confirmed Sale Basis/), { target: { value: '12845' } });
        fireEvent.click(screen.getByRole('button', { name: 'Preview reconciliation' }));
        await waitFor(() => expect(screen.getByText(/Book Estimated Basis/)).toBeInTheDocument());

        mocks.addSpy.mockRejectedValueOnce(new ReconciliationError('此交易參考編號已存在，避免重複入帳'));
        fireEvent.click(screen.getByRole('button', { name: 'Apply reconciliation' }));
        await waitFor(() => expect(screen.getByText('此交易參考編號已存在，避免重複入帳')).toBeInTheDocument());
    });
});
