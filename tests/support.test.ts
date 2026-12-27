import { afterEach, describe, it, expect } from 'vitest';
import {
  SUPPORT_CONFIG,
  SUPPORT_COOLDOWN_MS,
  shouldShowSupportPrompt,
  getActiveSupportUrl,
} from '../lib/support';

const originalConfig = { ...SUPPORT_CONFIG };

function setSupportConfig(
  overrides: Partial<Record<keyof typeof SUPPORT_CONFIG, string>>
) {
  Object.assign(SUPPORT_CONFIG, overrides);
}

describe('support config & 14-day cooldown', () => {
  afterEach(() => {
    Object.assign(SUPPORT_CONFIG, originalConfig);
  });

  it('points GITHUB_REPO_URL to the official repository', () => {
    expect(SUPPORT_CONFIG.GITHUB_REPO_URL).toBe(
      'https://github.com/vib3withsimran/AI-Context-Companion'
    );
  });

  it('shows support prompt when never dismissed (0)', () => {
    expect(shouldShowSupportPrompt(0, 1_000_000)).toBe(true);
  });

  it('hides support prompt within 14 days of dismissal', () => {
    const now = 1_700_000_000_000;
    const dismissedRecently = now - (SUPPORT_COOLDOWN_MS - 60_000);
    expect(shouldShowSupportPrompt(dismissedRecently, now)).toBe(false);
  });

  it('shows support prompt again after 14 days have elapsed', () => {
    const now = 1_700_000_000_000;
    const dismissedLongAgo = now - SUPPORT_COOLDOWN_MS - 1;
    expect(shouldShowSupportPrompt(dismissedLongAgo, now)).toBe(true);
  });

  it('falls back to website #support section when donation URLs are empty', () => {
    setSupportConfig({
      BUY_ME_A_COFFEE_URL: '',
      KOFI_URL: '',
      GITHUB_SPONSORS_URL: '',
      RAZORPAY_UPI_URL: '',
    });

    expect(getActiveSupportUrl()).toBe(
      SUPPORT_CONFIG.SUPPORT_PAGE_URL
    );
  });

  it('selects Buy Me a Coffee when it is the only configured destination', () => {
    setSupportConfig({
      BUY_ME_A_COFFEE_URL: 'https://example.org/coffee',
      KOFI_URL: '',
      GITHUB_SPONSORS_URL: '',
      RAZORPAY_UPI_URL: '',
    });

    expect(getActiveSupportUrl()).toBe('https://example.org/coffee');
  });

  it('selects Ko-fi when it is the only configured destination', () => {
    setSupportConfig({
      BUY_ME_A_COFFEE_URL: '',
      KOFI_URL: 'https://example.org/kofi',
      GITHUB_SPONSORS_URL: '',
      RAZORPAY_UPI_URL: '',
    });

    expect(getActiveSupportUrl()).toBe('https://example.org/kofi');
  });

  it('selects GitHub Sponsors when it is the only configured destination', () => {
    setSupportConfig({
      BUY_ME_A_COFFEE_URL: '',
      KOFI_URL: '',
      GITHUB_SPONSORS_URL: 'https://example.org/sponsors',
      RAZORPAY_UPI_URL: '',
    });

    expect(getActiveSupportUrl()).toBe('https://example.org/sponsors');
  });

  it('selects Razorpay UPI when it is the only configured destination', () => {
    setSupportConfig({
      BUY_ME_A_COFFEE_URL: '',
      KOFI_URL: '',
      GITHUB_SPONSORS_URL: '',
      RAZORPAY_UPI_URL: 'https://example.org/upi',
    });

    expect(getActiveSupportUrl()).toBe('https://example.org/upi');
  });

  it('prioritizes Buy Me a Coffee when all destinations are configured', () => {
    setSupportConfig({
      BUY_ME_A_COFFEE_URL: 'https://example.org/coffee',
      KOFI_URL: 'https://example.org/kofi',
      GITHUB_SPONSORS_URL: 'https://example.org/sponsors',
      RAZORPAY_UPI_URL: 'https://example.org/upi',
    });

    expect(getActiveSupportUrl()).toBe('https://example.org/coffee');
  });

  it('falls through each destination in the configured priority order', () => {
    setSupportConfig({
      BUY_ME_A_COFFEE_URL: 'https://example.org/coffee',
      KOFI_URL: 'https://example.org/kofi',
      GITHUB_SPONSORS_URL: 'https://example.org/sponsors',
      RAZORPAY_UPI_URL: 'https://example.org/upi',
    });

    expect(getActiveSupportUrl()).toBe('https://example.org/coffee');

    setSupportConfig({ BUY_ME_A_COFFEE_URL: '' });
    expect(getActiveSupportUrl()).toBe('https://example.org/kofi');

    setSupportConfig({ KOFI_URL: '' });
    expect(getActiveSupportUrl()).toBe('https://example.org/sponsors');

    setSupportConfig({ GITHUB_SPONSORS_URL: '' });
    expect(getActiveSupportUrl()).toBe('https://example.org/upi');

    setSupportConfig({ RAZORPAY_UPI_URL: '' });
    expect(getActiveSupportUrl()).toBe(
      SUPPORT_CONFIG.SUPPORT_PAGE_URL
    );
  });
});
