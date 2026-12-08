import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AnnualHeatmap, COLOR_SCHEME_STORAGE_KEY } from '../AnnualHeatmap';
import type { HistoryRecord } from '../../db/database';

describe('AnnualHeatmap', () => {
    beforeEach(() => {
        localStorage.clear();
        vi.clearAllMocks();
    });

    it('renders empty state when there is no history', () => {
        render(<AnnualHeatmap data={[]} language="en" />);
        expect(screen.getByRole('status')).toHaveTextContent('No saved history snapshots yet for the annual heatmap.');
        expect(screen.queryByTestId('annual-heatmap')).toBeNull();
    });

    it('renders unavailable message when history contains mixed currencies', () => {
        const data: HistoryRecord[] = [
            { id: 1, date: '2026-01-31', totalValue: 100000, currency: 'TWD' },
            { id: 2, date: '2026-02-28', totalValue: 3000, currency: 'USD' },
        ];
        render(<AnnualHeatmap data={data} language="zh" />);
        expect(screen.getByRole('status')).toHaveTextContent('跨年度熱力圖需要單一幣別的歷史快照');
        expect(screen.queryByTestId('annual-heatmap')).toBeNull();
    });

    it('renders multi-year rows newest-first, missing months as dashes, and signed percentages in EN and ZH', () => {
        const data: HistoryRecord[] = [
            { id: 1, date: '2024-11-10', totalValue: 100000, currency: 'TWD' },
            { id: 2, date: '2024-12-31', totalValue: 120000, currency: 'TWD' },
            { id: 3, date: '2025-01-31', totalValue: 132000, currency: 'TWD' },
            // Feb 2025 missing
            { id: 4, date: '2025-03-31', totalValue: 118800, currency: 'TWD' },
        ];

        const { rerender } = render(<AnnualHeatmap data={data} language="en" />);

        expect(screen.getByText('Annual Monthly Heatmap')).toBeInTheDocument();
        expect(screen.getByText('2024 – 2025 · TWD')).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: 'Jan' })).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: 'Dec' })).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: 'Annual' })).toBeInTheDocument();

        const rowHeaders = screen.getAllByRole('rowheader').map((el) => el.textContent);
        expect(rowHeaders).toEqual(['2025', '2024']);

        const jan2025Btn = document.querySelector('[data-heatmap-date="2025-01-31"]');
        expect(jan2025Btn?.textContent).toBe('+10.0%');
        expect(jan2025Btn?.className).toContain('up');

        const mar2025Btn = document.querySelector('[data-heatmap-date="2025-03-31"]');
        expect(mar2025Btn?.textContent).toBe('-10.0%');
        expect(mar2025Btn?.className).toContain('down');

        const feb2025Empty = document.querySelector('td[aria-label="2025-02"]');
        expect(feb2025Empty?.textContent).toBe('—');

        rerender(<AnnualHeatmap data={data} language="zh" />);
        expect(screen.getByText('跨年度月變化熱力圖')).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: '1月' })).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: '12月' })).toBeInTheDocument();
        expect(screen.getByRole('columnheader', { name: '年變化' })).toBeInTheDocument();
    });

    it('invokes onSelectDate on click and clears selection when clicking already-selected cell', () => {
        const onSelectDate = vi.fn();
        const data: HistoryRecord[] = [
            { id: 1, date: '2026-01-15', totalValue: 100000, currency: 'TWD' },
            { id: 2, date: '2026-02-28', totalValue: 115000, currency: 'TWD' },
        ];

        const { rerender } = render(
            <AnnualHeatmap data={data} language="en" selectedDate={null} onSelectDate={onSelectDate} />,
        );

        const febBtn = document.querySelector('[data-heatmap-date="2026-02-28"]') as HTMLButtonElement;
        expect(febBtn).not.toBeNull();
        expect(febBtn.getAttribute('aria-pressed')).toBe('false');

        fireEvent.click(febBtn);
        expect(onSelectDate).toHaveBeenCalledWith('2026-02-28');

        rerender(
            <AnnualHeatmap data={data} language="en" selectedDate="2026-02-28" onSelectDate={onSelectDate} />,
        );
        expect(febBtn.getAttribute('aria-pressed')).toBe('true');
        expect(febBtn.className).toContain('selected');

        fireEvent.click(febBtn);
        expect(onSelectDate).toHaveBeenCalledWith(null);
    });

    it('masks monetary values in cells, titles, and aria-labels when hideValues is true', () => {
        const data: HistoryRecord[] = [
            { id: 1, date: '2026-01-15', totalValue: 123456, currency: 'TWD' },
            { id: 2, date: '2026-02-28', totalValue: 654321, currency: 'TWD' },
        ];

        const { container } = render(<AnnualHeatmap data={data} language="en" hideValues={true} />);

        const maskedCells = screen.getAllByText('••••');
        expect(maskedCells.length).toBeGreaterThanOrEqual(2);

        const html = container.innerHTML;
        expect(html).not.toContain('123456');
        expect(html).not.toContain('123,456');
        expect(html).not.toContain('654321');
        expect(html).not.toContain('654,321');
        expect(html).not.toContain('123.5K');
        expect(html).not.toContain('654.3K');

        const febBtn = document.querySelector('[data-heatmap-date="2026-02-28"]') as HTMLButtonElement;
        expect(febBtn.getAttribute('title')).not.toContain('654');
        expect(febBtn.getAttribute('aria-label')).not.toContain('654');
    });

    it('toggles color scheme between TW and Intl and persists preference to localStorage', () => {
        const data: HistoryRecord[] = [
            { id: 1, date: '2026-01-15', totalValue: 100000, currency: 'TWD' },
            { id: 2, date: '2026-02-28', totalValue: 110000, currency: 'TWD' },
        ];

        render(<AnnualHeatmap data={data} language="zh" />);

        const wrapper = screen.getByTestId('annual-heatmap');
        const toggle = screen.getByTestId('heatmap-color-toggle');

        expect(wrapper.className).toContain('color-scheme-tw');
        expect(toggle).toHaveTextContent('紅漲綠跌');

        fireEvent.click(toggle);

        expect(wrapper.className).toContain('color-scheme-intl');
        expect(toggle).toHaveTextContent('綠漲紅跌');
        expect(localStorage.getItem(COLOR_SCHEME_STORAGE_KEY)).toBe('intl');
    });

    it('renders explicit insufficient-history explanation when only one snapshot exists', () => {
        const data: HistoryRecord[] = [
            { id: 1, date: '2026-03-15', totalValue: 500000, currency: 'TWD' },
        ];

        const { rerender } = render(<AnnualHeatmap data={data} language="en" />);
        expect(screen.getByRole('status')).toHaveTextContent(
            'At least two saved snapshots on different dates are needed to calculate monthly and annual changes.',
        );
        expect(screen.getByTestId('annual-heatmap')).toBeInTheDocument();

        rerender(<AnnualHeatmap data={data} language="zh" />);
        expect(screen.getByRole('status')).toHaveTextContent(
            '至少需要兩筆不同日期的歷史快照，才能計算月與年變化。',
        );
        expect(screen.getByTestId('annual-heatmap')).toBeInTheDocument();
    });
});
