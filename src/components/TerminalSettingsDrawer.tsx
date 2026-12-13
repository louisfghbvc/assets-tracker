import { useEffect, useState, type FC } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, X } from 'lucide-react';
import type { MarketColorScheme } from './AnnualHeatmap';
import type { PriceScaleType } from '../services/terminalData';
import { translations, type Language } from '../translations';
import {
    DEFAULT_INDICATOR_SETTINGS,
    INDICATOR_PARAM_BOUNDS,
    sanitizeIndicatorSettings,
    type TerminalIndicatorParams,
    type TerminalIndicatorSettings,
} from '../utils/terminalIndicators';

export interface TerminalSettingsDrawerProps {
    isOpen: boolean;
    onClose: () => void;
    scaleMode: PriceScaleType;
    onChangeScaleMode: (mode: PriceScaleType) => void;
    colorScheme: MarketColorScheme;
    onToggleColorScheme: () => void;
    indicators: TerminalIndicatorSettings;
    onUpdateIndicators: (next: TerminalIndicatorSettings) => void;
    language: Language;
}

const SCALES: PriceScaleType[] = ['normal', 'percent', 'log'];

interface NumberInputProps {
    label?: string;
    value: number;
    min: number;
    max: number;
    step?: number;
    testId: string;
    onCommit: (next: number) => void;
    onInvalidFeedback: (invalid: boolean) => void;
}

const ParamNumberInput: FC<NumberInputProps> = ({
    label,
    value,
    min,
    max,
    step = 1,
    testId,
    onCommit,
    onInvalidFeedback,
}) => {
    const [draft, setDraft] = useState<string>(String(value));
    const [isOutOfRange, setIsOutOfRange] = useState<boolean>(false);

    useEffect(() => {
        setDraft(String(value));
        setIsOutOfRange(false);
    }, [value]);

    const handleChange = (rawText: string) => {
        setDraft(rawText);
        const parsed = Number(rawText);
        if (rawText.trim() === '' || !Number.isFinite(parsed) || parsed < min || parsed > max) {
            setIsOutOfRange(true);
            onInvalidFeedback(true);
            return;
        }
        setIsOutOfRange(false);
        onInvalidFeedback(false);
        onCommit(step < 1 ? Math.round(parsed * 10) / 10 : Math.round(parsed));
    };

    const handleBlur = () => {
        const parsed = Number(draft);
        if (draft.trim() === '' || !Number.isFinite(parsed)) {
            setDraft(String(value));
            setIsOutOfRange(false);
            onInvalidFeedback(false);
            return;
        }
        const clamped = Math.min(max, Math.max(min, step < 1 ? Math.round(parsed * 10) / 10 : Math.round(parsed)));
        setDraft(String(clamped));
        setIsOutOfRange(false);
        onInvalidFeedback(false);
        if (clamped !== value) {
            onCommit(clamped);
        }
    };

    return (
        <label className={`drawer-param-cell${isOutOfRange ? ' invalid' : ''}`}>
            {label && <span>{label}</span>}
            <input
                type="number"
                inputMode={step < 1 ? 'decimal' : 'numeric'}
                min={min}
                max={max}
                step={step}
                value={draft}
                data-testid={testId}
                aria-invalid={isOutOfRange}
                onChange={(e) => handleChange(e.target.value)}
                onBlur={handleBlur}
            />
        </label>
    );
};

export const TerminalSettingsDrawer: FC<TerminalSettingsDrawerProps> = ({
    isOpen,
    onClose,
    scaleMode,
    onChangeScaleMode,
    colorScheme,
    onToggleColorScheme,
    indicators,
    onUpdateIndicators,
    language,
}) => {
    const t = translations[language];
    const [hasInvalidInput, setHasInvalidInput] = useState<boolean>(false);

    useEffect(() => {
        if (!isOpen) setHasInvalidInput(false);
    }, [isOpen]);

    if (!isOpen || typeof document === 'undefined') return null;

    const scaleLabels: Record<PriceScaleType, string> = {
        normal: t.terminalScaleNormal,
        percent: t.terminalScalePercent,
        log: t.terminalScaleLog,
    };

    const commitParams = (patch: Partial<TerminalIndicatorParams>) => {
        onUpdateIndicators(
            sanitizeIndicatorSettings({
                ...indicators,
                params: {
                    ...indicators.params,
                    ...patch,
                },
            }),
        );
    };

    const handleResetDefaults = () => {
        setHasInvalidInput(false);
        onUpdateIndicators(sanitizeIndicatorSettings({
            ...DEFAULT_INDICATOR_SETTINGS,
            activeSubPane: indicators.activeSubPane,
        }));
    };

    const { params } = indicators;

    return createPortal(
        <div
            className="modal-overlay terminal-drawer-overlay"
            data-testid="terminal-settings-drawer"
            onClick={onClose}
        >
            <div
                className="modal-content terminal-settings-sheet"
                onClick={(e) => e.stopPropagation()}
            >
                <div className="modal-header">
                    <h3>{t.terminalSettingsTitle}</h3>
                    <button
                        type="button"
                        className="close-btn"
                        aria-label={t.cancel}
                        onClick={onClose}
                    >
                        <X size={18} />
                    </button>
                </div>

                <div className="drawer-section">
                    <p className="drawer-section-title">{t.terminalSectionDisplay}</p>
                    <div className="drawer-display-row">
                        <span className="drawer-row-label">{t.terminalScaleModeLabel}</span>
                        <div className="terminal-pill-group">
                            {SCALES.map((mode) => (
                                <button
                                    key={mode}
                                    type="button"
                                    data-testid={`terminal-scale-${mode}`}
                                    aria-pressed={scaleMode === mode}
                                    className={`terminal-pill${scaleMode === mode ? ' active' : ''}`}
                                    onClick={() => onChangeScaleMode(mode)}
                                >
                                    {scaleLabels[mode]}
                                </button>
                            ))}
                        </div>
                    </div>

                    <div className="drawer-display-row">
                        <span className="drawer-row-label">{t.terminalColorSchemeLabel}</span>
                        <button
                            type="button"
                            className="terminal-mode-chip"
                            data-testid="terminal-color-toggle"
                            aria-pressed={colorScheme === 'tw'}
                            onClick={onToggleColorScheme}
                        >
                            {colorScheme === 'tw' ? t.heatmapColorTW : t.heatmapColorIntl}
                        </button>
                    </div>
                </div>

                <div className="drawer-section">
                    <p className="drawer-section-title">{t.terminalSectionOverlays}</p>
                    {hasInvalidInput && (
                        <p className="drawer-validation-hint" role="status">
                            {t.terminalParamInvalidHint}
                        </p>
                    )}

                    <div className="drawer-param-group">
                        <span className="drawer-param-label">{t.terminalParamMaPeriods}</span>
                        <div className="drawer-param-grid cols-4">
                            {params.maPeriods.map((period, idx) => (
                                <ParamNumberInput
                                    key={idx}
                                    label={`MA${idx + 1}`}
                                    value={period}
                                    min={INDICATOR_PARAM_BOUNDS.maPeriod.min}
                                    max={INDICATOR_PARAM_BOUNDS.maPeriod.max}
                                    testId={`param-ma-${idx}`}
                                    onInvalidFeedback={setHasInvalidInput}
                                    onCommit={(nextVal) => {
                                        const nextMa = [...params.maPeriods] as [number, number, number, number];
                                        nextMa[idx] = nextVal;
                                        commitParams({ maPeriods: nextMa });
                                    }}
                                />
                            ))}
                        </div>
                    </div>

                    <div className="drawer-param-group">
                        <span className="drawer-param-label">{t.terminalParamBb}</span>
                        <div className="drawer-param-grid cols-2">
                            <ParamNumberInput
                                label={t.terminalParamPeriod}
                                value={params.bbPeriod}
                                min={INDICATOR_PARAM_BOUNDS.bbPeriod.min}
                                max={INDICATOR_PARAM_BOUNDS.bbPeriod.max}
                                testId="param-bb-period"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(bbPeriod) => commitParams({ bbPeriod })}
                            />
                            <ParamNumberInput
                                label={t.terminalParamStdDev}
                                value={params.bbStdDev}
                                min={INDICATOR_PARAM_BOUNDS.bbStdDev.min}
                                max={INDICATOR_PARAM_BOUNDS.bbStdDev.max}
                                step={0.1}
                                testId="param-bb-stddev"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(bbStdDev) => commitParams({ bbStdDev })}
                            />
                        </div>
                    </div>

                    <div className="drawer-param-group">
                        <span className="drawer-param-label">{t.terminalParamVwapPeriod}</span>
                        <div className="drawer-param-grid cols-2">
                            <ParamNumberInput
                                label={t.terminalParamPeriod}
                                value={params.vwapPeriod}
                                min={INDICATOR_PARAM_BOUNDS.vwapPeriod.min}
                                max={INDICATOR_PARAM_BOUNDS.vwapPeriod.max}
                                testId="param-vwap-period"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(vwapPeriod) => commitParams({ vwapPeriod })}
                            />
                        </div>
                    </div>
                </div>

                <div className="drawer-section">
                    <p className="drawer-section-title">{t.terminalSectionSubParams}</p>

                    <div className="drawer-param-group">
                        <span className="drawer-param-label">{t.terminalParamVma}</span>
                        <div className="drawer-param-grid cols-2">
                            <ParamNumberInput
                                label="MV1"
                                value={params.vmaFast}
                                min={INDICATOR_PARAM_BOUNDS.vmaFast.min}
                                max={INDICATOR_PARAM_BOUNDS.vmaFast.max}
                                testId="param-vma-fast"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(vmaFast) => commitParams({ vmaFast })}
                            />
                            <ParamNumberInput
                                label="MV2"
                                value={params.vmaSlow}
                                min={INDICATOR_PARAM_BOUNDS.vmaSlow.min}
                                max={INDICATOR_PARAM_BOUNDS.vmaSlow.max}
                                testId="param-vma-slow"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(vmaSlow) => commitParams({ vmaSlow })}
                            />
                        </div>
                    </div>

                    <div className="drawer-param-group">
                        <span className="drawer-param-label">{t.terminalParamKdj}</span>
                        <div className="drawer-param-grid cols-3">
                            <ParamNumberInput
                                label="RSV"
                                value={params.kdjPeriod}
                                min={INDICATOR_PARAM_BOUNDS.kdjPeriod.min}
                                max={INDICATOR_PARAM_BOUNDS.kdjPeriod.max}
                                testId="param-kdj-period"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(kdjPeriod) => commitParams({ kdjPeriod })}
                            />
                            <ParamNumberInput
                                label="K"
                                value={params.kdjKSmooth}
                                min={INDICATOR_PARAM_BOUNDS.kdjKSmooth.min}
                                max={INDICATOR_PARAM_BOUNDS.kdjKSmooth.max}
                                testId="param-kdj-k"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(kdjKSmooth) => commitParams({ kdjKSmooth })}
                            />
                            <ParamNumberInput
                                label="D"
                                value={params.kdjDSmooth}
                                min={INDICATOR_PARAM_BOUNDS.kdjDSmooth.min}
                                max={INDICATOR_PARAM_BOUNDS.kdjDSmooth.max}
                                testId="param-kdj-d"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(kdjDSmooth) => commitParams({ kdjDSmooth })}
                            />
                        </div>
                    </div>

                    <div className="drawer-param-group">
                        <span className="drawer-param-label">{t.terminalParamMacd}</span>
                        <div className="drawer-param-grid cols-3">
                            <ParamNumberInput
                                label="Fast"
                                value={params.macdFast}
                                min={INDICATOR_PARAM_BOUNDS.macdFast.min}
                                max={INDICATOR_PARAM_BOUNDS.macdFast.max}
                                testId="param-macd-fast"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(macdFast) => commitParams({ macdFast })}
                            />
                            <ParamNumberInput
                                label="Slow"
                                value={params.macdSlow}
                                min={INDICATOR_PARAM_BOUNDS.macdSlow.min}
                                max={INDICATOR_PARAM_BOUNDS.macdSlow.max}
                                testId="param-macd-slow"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(macdSlow) => commitParams({ macdSlow })}
                            />
                            <ParamNumberInput
                                label="Sig"
                                value={params.macdSignal}
                                min={INDICATOR_PARAM_BOUNDS.macdSignal.min}
                                max={INDICATOR_PARAM_BOUNDS.macdSignal.max}
                                testId="param-macd-signal"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(macdSignal) => commitParams({ macdSignal })}
                            />
                        </div>
                    </div>

                    <div className="drawer-param-group">
                        <span className="drawer-param-label">{t.terminalParamBias}</span>
                        <div className="drawer-param-grid cols-3">
                            {params.biasPeriods.map((bp, idx) => (
                                <ParamNumberInput
                                    key={idx}
                                    label={`B${idx + 1}`}
                                    value={bp}
                                    min={INDICATOR_PARAM_BOUNDS.biasPeriod.min}
                                    max={INDICATOR_PARAM_BOUNDS.biasPeriod.max}
                                    testId={`param-bias-${idx}`}
                                    onInvalidFeedback={setHasInvalidInput}
                                    onCommit={(nextVal) => {
                                        const nextBias = [...params.biasPeriods] as [number, number, number];
                                        nextBias[idx] = nextVal;
                                        commitParams({ biasPeriods: nextBias });
                                    }}
                                />
                            ))}
                        </div>
                    </div>

                    <div className="drawer-param-grid cols-2">
                        <div className="drawer-param-group">
                            <span className="drawer-param-label">{t.terminalParamRsi}</span>
                            <ParamNumberInput
                                value={params.rsiPeriod}
                                min={INDICATOR_PARAM_BOUNDS.rsiPeriod.min}
                                max={INDICATOR_PARAM_BOUNDS.rsiPeriod.max}
                                testId="param-rsi-period"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(rsiPeriod) => commitParams({ rsiPeriod })}
                            />
                        </div>
                        <div className="drawer-param-group">
                            <span className="drawer-param-label">{t.terminalParamWr}</span>
                            <ParamNumberInput
                                value={params.wrPeriod}
                                min={INDICATOR_PARAM_BOUNDS.wrPeriod.min}
                                max={INDICATOR_PARAM_BOUNDS.wrPeriod.max}
                                testId="param-wr-period"
                                onInvalidFeedback={setHasInvalidInput}
                                onCommit={(wrPeriod) => commitParams({ wrPeriod })}
                            />
                        </div>
                    </div>
                </div>

                <div className="drawer-section">
                    <p className="drawer-section-title">{t.terminalSectionStructure}</p>
                    <div className="drawer-param-grid cols-3">
                        <ParamNumberInput
                            label={t.terminalParamSwingLen}
                            value={params.swingLen}
                            min={INDICATOR_PARAM_BOUNDS.swingLen.min}
                            max={INDICATOR_PARAM_BOUNDS.swingLen.max}
                            testId="param-swing-len"
                            onInvalidFeedback={setHasInvalidInput}
                            onCommit={(swingLen) => commitParams({ swingLen })}
                        />
                        <ParamNumberInput
                            label={t.terminalParamSmvZ}
                            value={params.smvZThreshold}
                            min={INDICATOR_PARAM_BOUNDS.smvZThreshold.min}
                            max={INDICATOR_PARAM_BOUNDS.smvZThreshold.max}
                            step={0.1}
                            testId="param-smv-z"
                            onInvalidFeedback={setHasInvalidInput}
                            onCommit={(smvZThreshold) => commitParams({ smvZThreshold })}
                        />
                        <ParamNumberInput
                            label={t.terminalParamSmvLen}
                            value={params.smvZLen}
                            min={INDICATOR_PARAM_BOUNDS.smvZLen.min}
                            max={INDICATOR_PARAM_BOUNDS.smvZLen.max}
                            testId="param-smv-len"
                            onInvalidFeedback={setHasInvalidInput}
                            onCommit={(smvZLen) => commitParams({ smvZLen })}
                        />
                    </div>
                </div>

                <div className="drawer-footer">
                    <button
                        type="button"
                        className="drawer-reset-btn"
                        data-testid="terminal-reset-indicators"
                        onClick={handleResetDefaults}
                    >
                        <RotateCcw size={15} />
                        <span>{t.terminalResetDefaults}</span>
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
};
