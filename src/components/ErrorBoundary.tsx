import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { Language } from '../translations';
import { clearChunkReloadGuard, isChunkLoadError } from '../utils/lazyWithRetry';

export interface ErrorBoundaryProps {
    children: ReactNode;
    variant?: 'fullscreen' | 'panel';
    language?: Language;
    resetKeys?: readonly unknown[];
    onReset?: () => void;
    onBack?: () => void;
    backLabel?: string;
    onReload?: () => void;
}

interface ErrorBoundaryState {
    hasError: boolean;
    error: unknown;
}

function getFallbackLanguage(explicitLanguage?: Language): Language {
    if (explicitLanguage === 'en' || explicitLanguage === 'zh') {
        return explicitLanguage;
    }
    if (typeof window === 'undefined') return 'zh';
    try {
        return window.localStorage.getItem('app_language') === 'en' ? 'en' : 'zh';
    } catch {
        return 'zh';
    }
}

function resetKeysChanged(
    prevKeys: readonly unknown[] | undefined,
    nextKeys: readonly unknown[] | undefined,
): boolean {
    if (!prevKeys && !nextKeys) return false;
    if (!prevKeys || !nextKeys) return true;
    if (prevKeys.length !== nextKeys.length) return true;
    for (let i = 0; i < prevKeys.length; i += 1) {
        if (!Object.is(prevKeys[i], nextKeys[i])) return true;
    }
    return false;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    state: ErrorBoundaryState = {
        hasError: false,
        error: null,
    };

    static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
        return {
            hasError: true,
            error,
        };
    }

    componentDidCatch(error: unknown, info: ErrorInfo): void {
        console.error('[ErrorBoundary]', error, info.componentStack);
    }

    componentDidUpdate(prevProps: ErrorBoundaryProps): void {
        if (this.state.hasError && resetKeysChanged(prevProps.resetKeys, this.props.resetKeys)) {
            this.setState({ hasError: false, error: null });
        }
    }

    private handleRetry = () => {
        this.setState({ hasError: false, error: null });
        this.props.onReset?.();
    };

    private handleReload = () => {
        clearChunkReloadGuard();
        if (this.props.onReload) {
            this.props.onReload();
            return;
        }
        if (typeof window !== 'undefined') {
            window.location.reload();
        }
    };

    private handleBack = () => {
        this.setState({ hasError: false, error: null });
        this.props.onBack?.();
    };

    render(): ReactNode {
        if (!this.state.hasError) {
            return this.props.children;
        }

        const variant = this.props.variant ?? 'panel';
        const lang = getFallbackLanguage(this.props.language);
        const isZh = lang === 'zh';
        const chunkError = isChunkLoadError(this.state.error);

        const title = chunkError
            ? (isZh ? '頁面需要重新載入' : 'Page Needs Reload')
            : (isZh ? '此頁面發生異常' : 'Something Went Wrong');

        const description = chunkError
            ? (isZh
                ? '偵測到應用程式已更新或網路暫時中斷，請重新整理以載入最新版本。'
                : 'A newer version of the app was deployed or the connection dropped. Reload to load the latest version.')
            : (isZh
                ? '載入此畫面時發生非預期錯誤，您可以重試或重新整理頁面。'
                : 'An unexpected error occurred while rendering this view. You can retry or reload the page.');

        const reloadLabel = isZh ? '重新整理頁面' : 'Reload App';
        const retryLabel = isZh ? '重試' : 'Retry';
        const backLabel = this.props.backLabel || (isZh ? '返回' : 'Back');

        return (
            <div
                className={`error-boundary-container ${variant}`}
                data-testid="error-boundary-fallback"
                role="alert"
            >
                <div className="error-boundary-card">
                    <div className="error-boundary-icon" aria-hidden="true">
                        <AlertTriangle size={28} />
                    </div>
                    <h2 className="error-boundary-title">{title}</h2>
                    <p className="error-boundary-desc">{description}</p>
                    <div className="error-boundary-actions">
                        {chunkError ? (
                            <>
                                <button
                                    type="button"
                                    className="error-boundary-btn-primary"
                                    data-testid="error-boundary-reload"
                                    onClick={this.handleReload}
                                >
                                    <RefreshCw size={16} />
                                    <span>{reloadLabel}</span>
                                </button>
                                {this.props.onBack && (
                                    <button
                                        type="button"
                                        className="error-boundary-btn-secondary"
                                        data-testid="error-boundary-back"
                                        onClick={this.handleBack}
                                    >
                                        {backLabel}
                                    </button>
                                )}
                            </>
                        ) : (
                            <>
                                <button
                                    type="button"
                                    className="error-boundary-btn-primary"
                                    data-testid="error-boundary-retry"
                                    onClick={this.handleRetry}
                                >
                                    <RefreshCw size={16} />
                                    <span>{retryLabel}</span>
                                </button>
                                <button
                                    type="button"
                                    className="error-boundary-btn-secondary"
                                    data-testid="error-boundary-reload"
                                    onClick={this.handleReload}
                                >
                                    {reloadLabel}
                                </button>
                                {this.props.onBack && (
                                    <button
                                        type="button"
                                        className="error-boundary-btn-secondary"
                                        data-testid="error-boundary-back"
                                        onClick={this.handleBack}
                                    >
                                        {backLabel}
                                    </button>
                                )}
                            </>
                        )}
                    </div>
                </div>
            </div>
        );
    }
}
