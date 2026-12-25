import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TerminalFibonacciCard } from '../TerminalFibonacciCard';
import { computeFibonacciGrid, type FibonacciAnchorInfo } from '../../utils/terminalFibonacci';

const ANCHOR: FibonacciAnchorInfo = {
    baseLow: 100,
    baseLowDate: '2026-03-10',
    source: 'window_120_400',
    oneYearHigh: 200,
    oneYearHighDate: '2026-10-15',
    sampleBars: 250,
};

describe('TerminalFibonacciCard', () => {
    it('renders collapsed header and expands to show inputs, quick-fill chips, and 9-level grid', () => {
        const onToggleExpanded = vi.fn();
        const onChangeConfig = vi.fn();
        const onClearConfig = vi.fn();
        const onToggleShowOnChart = vi.fn();

        const emptyGrid = computeFibonacciGrid(100, null, 150);
        const { rerender } = render(
            <TerminalFibonacciCard
                symbol="2330.TW"
                anchor={ANCHOR}
                loadingAnchor={false}
                currentPrice={150}
                analystTargetMean={230}
                colorScheme="tw"
                language="zh"
                expanded={false}
                onToggleExpanded={onToggleExpanded}
                config={{ targetPrice: null, customBaseLow: null }}
                onChangeConfig={onChangeConfig}
                onClearConfig={onClearConfig}
                showOnChart={false}
                onToggleShowOnChart={onToggleShowOnChart}
                grid={emptyGrid}
            />,
        );

        expect(screen.queryByTestId('fib-card-body')).not.toBeInTheDocument();
        fireEvent.click(screen.getByTestId('fib-card-toggle'));
        expect(onToggleExpanded).toHaveBeenCalledTimes(1);

        rerender(
            <TerminalFibonacciCard
                symbol="2330.TW"
                anchor={ANCHOR}
                loadingAnchor={false}
                currentPrice={150}
                analystTargetMean={230}
                colorScheme="tw"
                language="zh"
                expanded
                onToggleExpanded={onToggleExpanded}
                config={{ targetPrice: null, customBaseLow: null }}
                onChangeConfig={onChangeConfig}
                onClearConfig={onClearConfig}
                showOnChart={false}
                onToggleShowOnChart={onToggleShowOnChart}
                grid={emptyGrid}
            />,
        );

        expect(screen.getByTestId('fib-chart-toggle')).toBeDisabled();
        expect(screen.getByTestId('fib-validation-msg')).toHaveTextContent('請輸入目標價');

        fireEvent.click(screen.getByTestId('fib-apply-1y-high'));
        expect(onChangeConfig).toHaveBeenCalledWith({ targetPrice: 200, customBaseLow: null });

        fireEvent.click(screen.getByTestId('fib-apply-analyst-target'));
        expect(onChangeConfig).toHaveBeenCalledWith({ targetPrice: 230, customBaseLow: null });

        const validGrid = computeFibonacciGrid(100, 200, 150);
        rerender(
            <TerminalFibonacciCard
                symbol="2330.TW"
                anchor={ANCHOR}
                loadingAnchor={false}
                currentPrice={150}
                colorScheme="tw"
                language="zh"
                expanded
                onToggleExpanded={onToggleExpanded}
                config={{ targetPrice: 200, customBaseLow: null }}
                onChangeConfig={onChangeConfig}
                onClearConfig={onClearConfig}
                showOnChart={false}
                onToggleShowOnChart={onToggleShowOnChart}
                grid={validGrid}
            />,
        );

        expect(screen.getByTestId('fib-levels-grid')).toBeInTheDocument();
        expect(screen.getByTestId('fib-level-0.0')).toHaveTextContent('100.00');
        expect(screen.getByTestId('fib-level-0.618')).toHaveTextContent('161.80');
        expect(screen.getByTestId('fib-level-2.618')).toHaveTextContent('361.80');
        expect(screen.getByTestId('fib-level-0.5')).toHaveClass('is-nearest');
        expect(screen.getByTestId('fib-level-0.5')).toHaveTextContent('0.0%');
        expect(screen.getByTestId('fib-chart-toggle')).not.toBeDisabled();

        fireEvent.click(screen.getByTestId('fib-chart-toggle'));
        expect(onToggleShowOnChart).toHaveBeenCalledTimes(1);
    });

    it('supports manual base override, reset-to-auto, invalid target error in English, and clear', () => {
        const onChangeConfig = vi.fn();
        const onClearConfig = vi.fn();
        const invalidGrid = computeFibonacciGrid(220, 200, 210);

        render(
            <TerminalFibonacciCard
                symbol="NVDA"
                anchor={ANCHOR}
                loadingAnchor={false}
                currentPrice={210}
                colorScheme="intl"
                language="en"
                expanded
                onToggleExpanded={vi.fn()}
                config={{ targetPrice: 200, customBaseLow: 220 }}
                onChangeConfig={onChangeConfig}
                onClearConfig={onClearConfig}
                showOnChart={false}
                onToggleShowOnChart={vi.fn()}
                grid={invalidGrid}
            />,
        );

        expect(screen.getByTestId('fib-validation-msg')).toHaveTextContent(
            'Target price (Fib 1.0) must be higher than base low (Fib 0.0).',
        );
        expect(screen.queryByTestId('fib-levels-grid')).not.toBeInTheDocument();

        fireEvent.click(screen.getByTestId('fib-reset-base-btn'));
        expect(onChangeConfig).toHaveBeenCalledWith({ targetPrice: 200, customBaseLow: null });

        fireEvent.click(screen.getByTestId('fib-clear-btn'));
        expect(onClearConfig).toHaveBeenCalledTimes(1);
    });
});
