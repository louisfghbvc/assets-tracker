export declare const ALLOWED_TARGET_HOSTS: Set<string>;
export declare function isAllowedTargetUrl(rawUrl: unknown): boolean;
export declare function isAllowedOrigin(
    origin: string,
    env?: { ALLOWED_ORIGINS?: string },
): boolean;
export declare function buildCorsHeaders(origin?: string): Record<string, string>;

declare const worker: {
    fetch(request: Request, env?: { ALLOWED_ORIGINS?: string }): Promise<Response>;
};

export default worker;
