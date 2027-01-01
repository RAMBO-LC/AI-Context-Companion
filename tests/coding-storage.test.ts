import { afterEach, expect, it, vi } from 'vitest';
import { extractCodeArtifacts } from '@/lib/coding/extractor';
import { clearCodingSnapshot, saveCodingSnapshot } from '@/lib/coding/storage';

afterEach(() => vi.unstubAllGlobals());

it.each([
  ['delete', 'error'],
  ['delete', 'abort'],
  ['put', 'abort'],
] as const)('rejects a snapshot %s on transaction %s and closes the database', async (method, event) => {
  const write = vi.fn();
  const tx = {
    objectStore: () => ({ [method]: write }),
    error: event === 'abort' ? null : new Error('Transaction failed'),
    onerror: null as (() => void) | null,
    onabort: null as (() => void) | null,
  };
  const db = { transaction: () => tx, close: vi.fn() };
  const request = { result: db, onsuccess: null as (() => void) | null };
  vi.stubGlobal('indexedDB', { open: () => request });

  const chatId = 'claude:/chat/example';
  const operation =
    method === 'delete'
      ? clearCodingSnapshot(chatId)
      : saveCodingSnapshot({
          chatId,
          provider: 'claude',
          title: 'Example',
          messageCount: 0,
          updatedAt: 1,
          ...extractCodeArtifacts('claude', document),
        });
  request.onsuccess!();
  await Promise.resolve();
  expect(write).toHaveBeenCalledWith(method === 'delete' ? chatId : expect.objectContaining({ chatId }));
  const fail = tx[`on${event}`];
  expect(fail).toBeTypeOf('function');
  fail!();
  await expect(operation).rejects.toThrow(tx.error ?? 'Snapshot transaction aborted');
  expect(db.close).toHaveBeenCalledOnce();
});
