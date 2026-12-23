import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import DatePickerInput, { shouldUseInlineDatePicker } from '../DatePickerInput';

describe('DatePickerInput', () => {
    const originalMatchMedia = window.matchMedia;
    const originalUserAgent = navigator.userAgent;
    const originalPlatform = navigator.platform;
    const originalMaxTouchPoints = navigator.maxTouchPoints;

    afterEach(() => {
        Object.defineProperty(window, 'matchMedia', { value: originalMatchMedia, configurable: true, writable: true });
        Object.defineProperty(navigator, 'userAgent', { value: originalUserAgent, configurable: true });
        Object.defineProperty(navigator, 'platform', { value: originalPlatform, configurable: true });
        Object.defineProperty(navigator, 'maxTouchPoints', { value: originalMaxTouchPoints, configurable: true });
        vi.restoreAllMocks();
    });

    it('renders native date input on desktop mode and forwards changes', () => {
        const onChange = vi.fn();
        render(
            <DatePickerInput
                value="2026-12-24"
                onChange={onChange}
                language="zh"
                ariaLabel="賣出日期"
                forceInlineCalendar={false}
            />,
        );

        const input = document.querySelector('input[type="date"]') as HTMLInputElement;
        expect(input).not.toBeNull();
        expect(input.value).toBe('2026-12-24');

        fireEvent.change(input, { target: { value: '2026-11-23' } });
        expect(onChange).toHaveBeenCalledWith('2026-11-23');
    });

    it('detects coarse pointer touch devices in shouldUseInlineDatePicker', () => {
        Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 X11; Linux x86_64', configurable: true });
        Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64', configurable: true });
        Object.defineProperty(navigator, 'maxTouchPoints', { value: 0, configurable: true });
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            writable: true,
            value: vi.fn((query: string) => ({
                matches: query === '(pointer: coarse)',
                media: query,
                onchange: null,
                addListener: vi.fn(),
                removeListener: vi.fn(),
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
                dispatchEvent: vi.fn(),
            })),
        });

        expect(shouldUseInlineDatePicker()).toBe(true);
    });

    it('opens inline calendar without native date input, navigates month, selects day, and closes immediately', () => {
        const onChange = vi.fn();
        render(
            <DatePickerInput
                value="2026-12-24"
                onChange={onChange}
                language="zh"
                ariaLabel="賣出日期"
                forceInlineCalendar
            />,
        );

        expect(document.querySelector('input[type="date"]')).toBeNull();

        const trigger = screen.getByRole('button', { name: '賣出日期' });
        expect(trigger).toHaveAttribute('type', 'button');
        expect(trigger).toHaveTextContent('2026-12-24');

        fireEvent.click(trigger);
        expect(screen.getByRole('dialog')).toBeInTheDocument();
        expect(screen.getByText('2026 年 12 月')).toBeInTheDocument();

        // Every button inside inline calendar must be type="button" so forms never submit accidentally
        const buttons = document.querySelectorAll('.date-picker-wrapper button');
        expect(buttons.length).toBeGreaterThan(0);
        buttons.forEach((btn) => {
            expect(btn).toHaveAttribute('type', 'button');
        });

        fireEvent.click(screen.getByRole('button', { name: '上個月' }));
        expect(screen.getByText('2026 年 11 月')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '2026-11-23' }));
        expect(onChange).toHaveBeenCalledWith('2026-11-23');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('supports year navigation, Today, and Clear when allowClear is enabled', () => {
        const onChange = vi.fn();
        render(
            <DatePickerInput
                value="2026-05-10"
                onChange={onChange}
                language="zh"
                allowClear
                ariaLabel="購買日期"
                forceInlineCalendar
            />,
        );

        fireEvent.click(screen.getByRole('button', { name: '購買日期' }));
        fireEvent.click(screen.getByRole('button', { name: '上一年' }));
        expect(screen.getByText('2025 年 5 月')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '下一年' }));
        expect(screen.getByText('2026 年 5 月')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '今天' }));
        const localToday = new Date().toLocaleDateString('sv');
        expect(onChange).toHaveBeenLastCalledWith(localToday);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '購買日期' }));
        fireEvent.click(screen.getByRole('button', { name: '清除' }));
        expect(onChange).toHaveBeenLastCalledWith('');
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
});
