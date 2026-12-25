import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TerminalMonteCarloCard } from '../TerminalMonteCarloCard';
import type { TerminalCandle } from '../../services/terminalData';
import { runMonteCarloSimulation } from '../../utils/terminalMonteCarlo';

function makeDailyBars(count: number): TerminalCandle[] {
    const startMs = Date.UTC(2026, 0, 1);
    return Array.from({ length: count }, (_, i) => {
        const close = 100 + i * 0.4 + Math.sin(i * 0.35) * 4;
        const date = new Date(startMs + i * 86_400_000).toISOString().slice(0, 10);
        return {
            time: date,
            chartTime: date,
            timestamp: Math.floor((startMs + i * 86_400_000) / 1000),
            open: close,
            high: close + 2,
            low: close - 2,
            close,
            volume: 100_000,
        };
    });
}

describe('TerminalMonteCarloCard', () => {
    it('renders collapsed summary and expands with parameter toggles, quantiles, histogram, and disclaimer', () => {
        const onToggleExpanded = vi.fn();
        const onChangeParams = vi.fn();
        const onToggleShowOnChart = vi.fn();
        const params = { horizonDays: 30 as const, volWindow: 20 as const, pathCount: 1000 as const };
        const result = runMonteCarloSimulation(makeDailyBars(80), '2330.TW', params);

        const { rerender } = render(
            <TerminalMonteCarloCard
                result={result}
                loadingData={false}
                params={params}
                onChangeParams={onChangeParams}
                colorScheme="tw"
                language="zh"
                expanded={false}
                onToggleExpanded={onToggleExpanded}
                showOnChart={false}
                onToggleShowOnChart={onToggleShowOnChart}
            />,
        );

        expect(screen.queryByTestId('mc-card-body')).not.toBeInTheDocument();
        expect(screen.getByTestId('mc-card-toggle')).toHaveTextContent('30D · HV20');
        fireEvent.click(screen.getByTestId('mc-card-toggle'));
        expect(onToggleExpanded).toHaveBeenCalledTimes(1);

        rerender(
            <TerminalMonteCarloCard
                result={result}
                loadingData={false}
                params={params}
                onChangeParams={onChangeParams}
                colorScheme="tw"
                language="zh"
                expanded
                onToggleExpanded={onToggleExpanded}
                showOnChart={false}
                onToggleShowOnChart={onToggleShowOnChart}
            />,
        );

        expect(screen.getByTestId('mc-quantiles-grid')).toBeInTheDocument();
        expect(screen.getByTestId('mc-quantile-P10')).toBeInTheDocument();
        expect(screen.getByTestId('mc-quantile-P50')).toHaveClass('is-median');
        expect(screen.getByTestId('mc-quantile-P90')).toBeInTheDocument();
        expect(screen.getByTestId('mc-histogram-svg')).toBeInTheDocument();
        expect(screen.getByTestId('mc-disclaimer')).toHaveTextContent('不構成投資建議');

        fireEvent.click(screen.getByTestId('mc-horizon-60'));
        expect(onChangeParams).toHaveBeenCalledWith({ horizonDays: 60 });

        fireEvent.click(screen.getByTestId('mc-vol-60'));
        expect(onChangeParams).toHaveBeenCalledWith({ volWindow: 60 });

        fireEvent.click(screen.getByTestId('mc-paths-2000'));
        expect(onChangeParams).toHaveBeenCalledWith({ pathCount: 2000 });

        fireEvent.click(screen.getByTestId('mc-chart-toggle'));
        expect(onToggleShowOnChart).toHaveBeenCalledTimes(1);
    });

    it('shows insufficient-data warning and disables chart overlay button in English', () => {
        const params = { horizonDays: 30 as const, volWindow: 20 as const, pathCount: 1000 as const };
        const invalidResult = runMonteCarloSimulation(makeDailyBars(3), 'NEW', params);

        render(
            <TerminalMonteCarloCard
                result={invalidResult}
                loadingData={false}
                params={params}
                onChangeParams={vi.fn()}
                colorScheme="intl"
                language="en"
                expanded
                onToggleExpanded={vi.fn()}
                showOnChart={false}
                onToggleShowOnChart={vi.fn()}
            />,
        );

        expect(screen.getByTestId('mc-chart-toggle')).toBeDisabled();
        expect(screen.getByTestId('mc-error-msg')).toHaveTextContent('At least 10 valid historical bars');
        expect(screen.getByTestId('mc-disclaimer')).toHaveTextContent('not investment advice');
    });
});
