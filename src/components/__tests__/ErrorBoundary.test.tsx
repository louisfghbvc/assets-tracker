import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ErrorBoundary } from '../ErrorBoundary';

function ThrowOnce({ shouldThrow, error }: { shouldThrow: boolean; error?: Error }) {
    if (shouldThrow) {
        throw error ?? new Error('Unexpected render failure');
    }
    return <div data-testid="healthy-child">Healthy Content</div>;
}

describe('ErrorBoundary', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('renders children when there is no error', () => {
        render(
            <ErrorBoundary language="zh">
                <div data-testid="ok-child">Rendered</div>
            </ErrorBoundary>,
        );
        expect(screen.getByTestId('ok-child')).toHaveTextContent('Rendered');
        expect(screen.queryByTestId('error-boundary-fallback')).not.toBeInTheDocument();
    });

    it('catches runtime errors and recovers on Retry when error clears', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        let fail = true;
        const onReset = vi.fn(() => {
            fail = false;
        });

        function DynamicChild() {
            if (fail) {
                throw new Error('Watchlist formatting crash');
            }
            return <div data-testid="recovered-child">Recovered</div>;
        }

        render(
            <ErrorBoundary language="zh" onReset={onReset}>
                <DynamicChild />
            </ErrorBoundary>,
        );

        expect(screen.getByTestId('error-boundary-fallback')).toHaveTextContent('此頁面發生異常');
        fireEvent.click(screen.getByTestId('error-boundary-retry'));

        expect(onReset).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('recovered-child')).toBeInTheDocument();
    });

    it('shows reload-first recovery UI and back CTA for chunk load errors', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const onReload = vi.fn();
        const onBack = vi.fn();

        render(
            <ErrorBoundary
                variant="panel"
                language="zh"
                onReload={onReload}
                onBack={onBack}
                backLabel="返回觀察清單"
            >
                <ThrowOnce
                    shouldThrow={true}
                    error={new TypeError('Failed to fetch dynamically imported module: TerminalView.js')}
                />
            </ErrorBoundary>,
        );

        const fallback = screen.getByTestId('error-boundary-fallback');
        expect(fallback).toHaveTextContent('頁面需要重新載入');
        expect(screen.queryByTestId('error-boundary-retry')).not.toBeInTheDocument();

        fireEvent.click(screen.getByTestId('error-boundary-reload'));
        expect(onReload).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByTestId('error-boundary-back'));
        expect(onBack).toHaveBeenCalledTimes(1);
    });

    it('resets error state automatically when resetKeys change', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});

        const { rerender } = render(
            <ErrorBoundary language="en" resetKeys={['terminal']}>
                <ThrowOnce shouldThrow={true} error={new Error('Tab 2 exploded')} />
            </ErrorBoundary>,
        );

        expect(screen.getByTestId('error-boundary-fallback')).toHaveTextContent('Something Went Wrong');

        rerender(
            <ErrorBoundary language="en" resetKeys={['assets']}>
                <ThrowOnce shouldThrow={false} />
            </ErrorBoundary>,
        );

        expect(screen.queryByTestId('error-boundary-fallback')).not.toBeInTheDocument();
        expect(screen.getByTestId('healthy-child')).toBeInTheDocument();
    });
});
