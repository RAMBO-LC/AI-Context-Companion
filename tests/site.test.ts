import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SITE_URL, resolveSiteUrl } from '../landing/lib/site';

describe('site origin resolver', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('defaults to the production origin', () => {
    expect(DEFAULT_SITE_URL).toBe('https://www.ai-context-companion.cv');
    expect(resolveSiteUrl(undefined)).toBe(DEFAULT_SITE_URL);
    expect(resolveSiteUrl('')).toBe(DEFAULT_SITE_URL);
    expect(resolveSiteUrl('   ')).toBe(DEFAULT_SITE_URL);
    expect(resolveSiteUrl('///')).toBe(DEFAULT_SITE_URL);
  });

  it('uses an override and strips trailing slashes', () => {
    expect(resolveSiteUrl('https://example.org')).toBe('https://example.org');
    expect(resolveSiteUrl('https://example.org/')).toBe('https://example.org');
    expect(resolveSiteUrl('  https://example.org///  ')).toBe('https://example.org');
  });

  it('resolves landing SITE_URL from VITE_SITE_URL', async () => {
    vi.stubEnv('VITE_SITE_URL', '');
    vi.resetModules();
    const blank = await import('../landing/lib/site');
    expect(blank.SITE_URL).toBe(DEFAULT_SITE_URL);

    vi.stubEnv('VITE_SITE_URL', 'https://example.org/');
    vi.resetModules();
    const overridden = await import('../landing/lib/site');
    expect(overridden.SITE_URL).toBe('https://example.org');
  });

  it('builds extension SITE_URLS without duplicate slashes', async () => {
    vi.stubEnv('VITE_SITE_URL', undefined);
    vi.resetModules();
    const defaultSite = await import('../lib/site');
    expect(defaultSite.SITE_URL).toBe(DEFAULT_SITE_URL);
    expect(defaultSite.SITE_URLS.support).toBe(`${DEFAULT_SITE_URL}/#support`);
    expect(defaultSite.SITE_URLS.privacy).toBe(`${DEFAULT_SITE_URL}/privacy`);

    vi.stubEnv('VITE_SITE_URL', 'https://example.org/');
    vi.resetModules();
    const overridden = await import('../lib/site');
    expect(overridden.SITE_URL).toBe('https://example.org');
    expect(overridden.SITE_URLS).toEqual({
      home: 'https://example.org',
      support: 'https://example.org/#support',
      pricing: 'https://example.org/#pricing',
      changelog: 'https://example.org/changelog',
      privacy: 'https://example.org/privacy',
      terms: 'https://example.org/terms',
      uninstall: 'https://example.org/uninstall',
    });
  });

  it('resolves the support fallback to the configured origin and /#support', async () => {
    vi.stubEnv('VITE_SITE_URL', 'https://example.org/');
    vi.resetModules();
    const support = await import('../lib/support');
    expect(support.SUPPORT_CONFIG.SUPPORT_PAGE_URL).toBe('https://example.org/#support');
    expect(support.getActiveSupportUrl()).toBe('https://example.org/#support');
  });

  it('generates sitemap and robots URLs from VITE_SITE_URL without duplicate slashes', async () => {
    vi.stubEnv('VITE_SITE_URL', 'https://example.org/');
    vi.resetModules();
    // Loaded at runtime so root tsc does not follow next imports in landing/.
    const load = async <T>(name: string): Promise<() => T> => (await import(`../landing/app/${name}.ts`)).default;
    const sitemap = await load<{ url: string }[]>('sitemap');
    const robots = await load<{ sitemap: string }>('robots');

    expect(sitemap().map((entry) => entry.url)).toEqual([
      'https://example.org',
      'https://example.org/changelog',
      'https://example.org/contact',
      'https://example.org/privacy',
      'https://example.org/terms',
    ]);
    expect(robots().sitemap).toBe('https://example.org/sitemap.xml');
  });
});
