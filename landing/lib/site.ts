export const DEFAULT_SITE_URL = "https://www.ai-context-companion.cv";

export function resolveSiteUrl(override?: string): string {
  const trimmed = override?.trim().replace(/\/+$/, "");
  return trimmed || DEFAULT_SITE_URL;
}

export const SITE_URL = resolveSiteUrl(typeof process !== "undefined" ? process.env.VITE_SITE_URL : undefined);
