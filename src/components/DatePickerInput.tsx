import React, { useEffect, useRef, useState } from 'react';
import { Calendar } from 'lucide-react';

export interface DatePickerInputProps {
    value: string; // 'YYYY-MM-DD' or ''
    onChange: (value: string) => void;
    language?: 'zh' | 'en';
    className?: string;
    placeholder?: string;
    allowClear?: boolean;
    ariaLabel?: string;
    disabled?: boolean;
    forceInlineCalendar?: boolean;
}

const ZH_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const EN_WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function shouldUseInlineDatePicker(): boolean {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') {
        return false;
    }
    const ua = navigator.userAgent || '';
    if (/iPad|iPhone|iPod/i.test(ua)) {
        return true;
    }
    if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) {
        return true;
    }
    return Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
}

function parseDateValue(value: string): { year: number; month: number; day: number } | null {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    if (!Number.isFinite(year) || month < 0 || month > 11 || day < 1 || day > 31) {
        return null;
    }
    return { year, month, day };
}

function formatDateValue(year: number, month: number, day: number): string {
    return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getLocalToday(): { year: number; month: number; day: number } {
    const now = new Date();
    return {
        year: now.getFullYear(),
        month: now.getMonth(),
        day: now.getDate(),
    };
}

function resetViewportScroll(): void {
    if (typeof window !== 'undefined' && window.scrollY !== 0) {
        window.scrollTo(0, 0);
    }
}

const DatePickerInput: React.FC<DatePickerInputProps> = ({
    value,
    onChange,
    language,
    className,
    placeholder,
    allowClear = false,
    ariaLabel,
    disabled = false,
    forceInlineCalendar,
}) => {
    const lang: 'zh' | 'en' = language ?? (
        typeof localStorage !== 'undefined' && localStorage.getItem('app_language') === 'en'
            ? 'en'
            : 'zh'
    );
    const useInline = forceInlineCalendar ?? shouldUseInlineDatePicker();

    const today = getLocalToday();
    const initialDate = parseDateValue(value) ?? today;

    const [isOpen, setIsOpen] = useState(false);
    const [viewYear, setViewYear] = useState(initialDate.year);
    const [viewMonth, setViewMonth] = useState(initialDate.month);

    const triggerRef = useRef<HTMLButtonElement>(null);
    const calendarRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!useInline || !isOpen) return;
        const rafId = requestAnimationFrame(() => {
            calendarRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        });
        return () => cancelAnimationFrame(rafId);
    }, [useInline, isOpen]);

    if (!useInline) {
        return (
            <input
                type="date"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onBlur={resetViewportScroll}
                className={className}
                aria-label={ariaLabel}
                disabled={disabled}
            />
        );
    }

    const handleToggle = () => {
        if (disabled) return;
        if (!isOpen) {
            const active = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
            if (active && active !== triggerRef.current && typeof active.blur === 'function') {
                active.blur();
            }
            const target = parseDateValue(value) ?? getLocalToday();
            setViewYear(target.year);
            setViewMonth(target.month);
            setIsOpen(true);
            return;
        }
        setIsOpen(false);
    };

    const handleSelectDate = (dateStr: string) => {
        onChange(dateStr);
        setIsOpen(false);
        resetViewportScroll();
    };

    const handlePrevMonth = () => {
        if (viewMonth === 0) {
            setViewYear((y) => y - 1);
            setViewMonth(11);
        } else {
            setViewMonth((m) => m - 1);
        }
    };

    const handleNextMonth = () => {
        if (viewMonth === 11) {
            setViewYear((y) => y + 1);
            setViewMonth(0);
        } else {
            setViewMonth((m) => m + 1);
        }
    };

    const handleSelectToday = () => {
        const now = getLocalToday();
        handleSelectDate(formatDateValue(now.year, now.month, now.day));
    };

    const handleClear = () => {
        handleSelectDate('');
    };

    const todayStr = formatDateValue(today.year, today.month, today.day);
    const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const weekdays = lang === 'zh' ? ZH_WEEKDAYS : EN_WEEKDAYS;
    const headerTitle = lang === 'zh'
        ? `${viewYear} 年 ${viewMonth + 1} 月`
        : `${EN_MONTHS[viewMonth]} ${viewYear}`;
    const triggerLabel = value || placeholder || (lang === 'zh' ? '選擇日期' : 'Select date');

    const leadingSpacers = Array.from({ length: firstWeekday }, (_, idx) => (
        <span key={`empty-${idx}`} className="date-picker-spacer" aria-hidden="true" />
    ));

    const dayCells = Array.from({ length: daysInMonth }, (_, idx) => {
        const day = idx + 1;
        const cellStr = formatDateValue(viewYear, viewMonth, day);
        const isSelected = cellStr === value;
        const isToday = cellStr === todayStr;
        const classes = [
            'date-picker-day',
            isSelected ? 'selected' : '',
            isToday ? 'today' : '',
        ].filter(Boolean).join(' ');

        return (
            <button
                key={cellStr}
                type="button"
                className={classes}
                data-date={cellStr}
                aria-label={cellStr}
                aria-pressed={isSelected}
                onClick={() => handleSelectDate(cellStr)}
            >
                {day}
            </button>
        );
    });

    return (
        <div className="date-picker-wrapper">
            <button
                ref={triggerRef}
                type="button"
                className={`date-picker-trigger ${className ?? ''} ${!value ? 'placeholder' : ''}`.trim()}
                aria-label={ariaLabel}
                aria-expanded={isOpen}
                disabled={disabled}
                onClick={handleToggle}
            >
                <span>{triggerLabel}</span>
                <Calendar size={17} aria-hidden="true" />
            </button>

            {isOpen && (
                <div
                    ref={calendarRef}
                    className="date-picker-calendar"
                    role="dialog"
                    aria-label={ariaLabel || (lang === 'zh' ? '選擇日期' : 'Calendar')}
                >
                    <div className="date-picker-header">
                        <div className="date-picker-nav-group">
                            <button
                                type="button"
                                className="date-picker-nav-btn"
                                aria-label={lang === 'zh' ? '上一年' : 'Previous year'}
                                onClick={() => setViewYear((y) => y - 1)}
                            >
                                «
                            </button>
                            <button
                                type="button"
                                className="date-picker-nav-btn"
                                aria-label={lang === 'zh' ? '上個月' : 'Previous month'}
                                onClick={handlePrevMonth}
                            >
                                ‹
                            </button>
                        </div>

                        <span className="date-picker-title">{headerTitle}</span>

                        <div className="date-picker-nav-group">
                            <button
                                type="button"
                                className="date-picker-nav-btn"
                                aria-label={lang === 'zh' ? '下個月' : 'Next month'}
                                onClick={handleNextMonth}
                            >
                                ›
                            </button>
                            <button
                                type="button"
                                className="date-picker-nav-btn"
                                aria-label={lang === 'zh' ? '下一年' : 'Next year'}
                                onClick={() => setViewYear((y) => y + 1)}
                            >
                                »
                            </button>
                        </div>
                    </div>

                    <div className="date-picker-weekdays" aria-hidden="true">
                        {weekdays.map((dayName) => (
                            <span key={dayName}>{dayName}</span>
                        ))}
                    </div>

                    <div className="date-picker-grid">
                        {leadingSpacers}
                        {dayCells}
                    </div>

                    <div className="date-picker-footer">
                        <button
                            type="button"
                            className="date-picker-footer-btn"
                            onClick={handleSelectToday}
                        >
                            {lang === 'zh' ? '今天' : 'Today'}
                        </button>
                        {allowClear && (
                            <button
                                type="button"
                                className="date-picker-footer-btn"
                                onClick={handleClear}
                            >
                                {lang === 'zh' ? '清除' : 'Clear'}
                            </button>
                        )}
                        <button
                            type="button"
                            className="date-picker-footer-btn"
                            onClick={() => setIsOpen(false)}
                        >
                            {lang === 'zh' ? '關閉' : 'Close'}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default DatePickerInput;
