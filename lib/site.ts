import { DEFAULT_SITE_URL, resolveSiteUrl } from '../landing/lib/site';

export { DEFAULT_SITE_URL, resolveSiteUrl };

export function createSiteUrls(baseUrl: string) {
  const origin = resolveSiteUrl(baseUrl);
  return {
    home: origin,
    support: `${origin}/#support`,
    pricing: `${origin}/#pricing`,
    changelog: `${origin}/changelog`,
    privacy: `${origin}/privacy`,
    terms: `${origin}/terms`,
    uninstall: `${origin}/uninstall`,
  } as const;
}

export const SITE_URL = resolveSiteUrl(import.meta.env?.VITE_SITE_URL);
export const SITE_URLS = createSiteUrls(SITE_URL);
