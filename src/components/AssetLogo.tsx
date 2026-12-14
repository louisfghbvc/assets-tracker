import { useEffect, useMemo, useState, type ReactNode } from 'react';

const failedLogos = new Set<string>();

export interface AssetLogoProps {
    symbol: string;
    market: string;
    fallbackIcon: ReactNode;
    className?: string;
}

export const AssetLogo = ({ symbol, market, fallbackIcon, className }: AssetLogoProps) => {
    const [hasError, setHasError] = useState(false);

    useEffect(() => {
        setHasError(false);
    }, [symbol, market]);

    const logoUrl = useMemo(() => {
        const s = symbol.includes(':') ? symbol.split(':')[1].trim().toUpperCase() : symbol.trim().toUpperCase();
        const cleanS = s.replace('.TW', '').replace('.TWO', '').trim();
        const cacheKey = `${market}:${cleanS}`;

        if (failedLogos.has(cacheKey) || hasError) return null;

        if (market === 'TW') {
            // Skip ETFs (usually starting with 00) for Taiwan to reduce noise
            if (cleanS.startsWith('00')) return null;
            // User verified that financialmodelingprep with .TW.png works for 2330.TW
            return `https://financialmodelingprep.com/image-stock/${cleanS}.TW.png`;
        }

        if (market === 'US') {
            return `https://financialmodelingprep.com/image-stock/${cleanS}.png`;
        }

        if (market === 'Crypto') {
            const cryptoSymbol = s.split('-')[0].toLowerCase();
            return `https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/128/color/${cryptoSymbol}.png`;
        }

        return null;
    }, [symbol, market, hasError]);

    if (!logoUrl) return <>{fallbackIcon}</>;

    return (
        <div className={className ? `asset-logo-container ${className}` : 'asset-logo-container'}>
            <img
                src={logoUrl}
                alt={symbol}
                onError={() => {
                    const s = symbol.includes(':') ? symbol.split(':')[1].trim().toUpperCase() : symbol.trim().toUpperCase();
                    const cleanS = s.replace('.TW', '').replace('.TWO', '').trim();
                    failedLogos.add(`${market}:${cleanS}`);
                    setHasError(true);
                }}
                className="asset-logo-img"
            />
        </div>
    );
};
