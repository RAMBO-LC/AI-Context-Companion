import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Handoff from '@/entrypoints/popup/tabs/Handoff';
import { browser } from '#imports';
import * as llm from '@/lib/llm';
import { DEFAULT_SETTINGS, handoffsItem, pendingItem, settingsItem } from '@/lib/storage';
import * as tab from '@/lib/tab';
import type { Conversation } from '@/lib/types';

const conversation: Conversation = {
  title: 'Garden planner',
  url: 'https://chatgpt.com/c/synthetic',
  provider: 'chatgpt',
  model: null,
  structured: true,
  messages: [
    { role: 'user', text: 'Plan a small herb garden.' },
    { role: 'assistant', text: 'We decided to plant basil. Next, label the pots.' },
  ],
};
const note = '\n\nManual note #170: Save a pot for thyme.';

const transcript = '## Full conversation transcript';
const warning = 'Discard manual edits?';

describe('Chat Handoff capsule edits', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.spyOn(tab, 'askTab').mockResolvedValue(conversation);
    vi.spyOn(handoffsItem, 'getValue').mockResolvedValue([]);
    vi.spyOn(handoffsItem, 'setValue').mockResolvedValue(undefined);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<Handoff />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function button(label: string) {
    const found = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing button: ${label}`);
    return found;
  }

  async function click(label: string) {
    await act(async () => button(label).click());
  }

  function editor() {
    const field = container.querySelector('textarea');
    if (!field) throw new Error('Missing capsule editor');
    return field;
  }

  async function edit(value: string) {
    const field = editor();
    await act(async () => {
      // Bypass React's value tracker just as native typing does.
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  function selections() {
    return Array.from(container.querySelectorAll('button[aria-pressed]'), (b) => b.getAttribute('aria-pressed'));
  }

  async function captureEdited() {
    await click('Capture this chat');
    const edited = editor().value + note;
    await edit(edited);
    expect(editor().value).toBe(edited);
    return edited;
  }

  it('keeps the exact manual note until the user approves regeneration', async () => {
    const edited = await captureEdited();
    await click('+ Transcript');
    expect(editor().value).toBe(edited);
    expect(container.textContent).toContain(warning);
    expect(container.textContent).toContain('Turning Transcript on');
  });

  it('immediately regenerates clean capsules, including after an exact manual restoration', async () => {
    await click('Capture this chat');
    expect(editor().value).not.toContain(transcript);
    expect(button('+ Transcript').getAttribute('aria-label')).toBe('Transcript');
    await click('+ Transcript');
    expect(button('✓ Transcript').getAttribute('aria-label')).toBe('Transcript');
    const original = editor().value;
    expect(original).toContain(transcript);
    expect(container.textContent).not.toContain(warning);
    await edit(original + note);
    await edit(original);
    await click('✓ Goal');
    expect(editor().value).not.toContain('## Problem / Goal');
    expect(editor().value).toContain(transcript);
    expect(container.textContent).not.toContain(warning);
  });

  it('recognizes restored provider text after the textarea normalizes line endings', async () => {
    vi.spyOn(settingsItem, 'getValue').mockResolvedValue({ ...DEFAULT_SETTINGS, llmProvider: 'openai' });
    vi.spyOn(llm, 'completeWithSettings').mockResolvedValue({
      mode: 'ai',
      providerUsed: 'OpenAI',
      text: 'A\r\nB\rC',
    });
    await click('Capture this chat');
    const displayed = 'A\nB\nC';
    await edit(displayed + note);
    await click('+ Transcript');
    expect(container.textContent).toContain(warning);
    await edit(displayed);
    await click('+ Transcript');
    expect(container.textContent).not.toContain(warning);
    expect(editor().value).toContain(transcript);
  });

  it('preserves all selections, metadata and text across repeated cancellations', async () => {
    const edited = await captureEdited();
    const initial = selections();
    expect(initial).toEqual(['true', 'true', 'true', 'true', 'true', 'false']);
    const metadata = container.textContent;
    for (const label of ['✓ Decisions', '+ Transcript', '✓ Decisions']) {
      await click(label);
      expect(selections()).toEqual(initial);
      await click('Keep edits');
      expect(container.textContent).toBe(metadata);
      expect(editor().value).toBe(edited);
      expect(selections()).toEqual(initial);
    }
  });

  it('blocks repeated and conflicting clicks, then applies only the requested change and resets the baseline', async () => {
    await captureEdited();
    await click('+ Transcript');
    for (const label of ['+ Transcript', '✓ Goal']) {
      expect(button(label).disabled).toBe(true);
      await click(label);
    }
    expect(container.querySelectorAll('[role="group"]')).toHaveLength(1);
    await click('Regenerate capsule');
    expect(editor().value).not.toContain(note);
    expect(editor().value).toContain(transcript);
    expect(editor().value).toContain('## Problem / Goal');
    expect(selections()).toEqual(Array(6).fill('true'));
    expect(container.textContent).not.toContain(warning);
    await click('✓ Decisions');
    expect(editor().value).not.toContain('## Decisions made & constraints');
    expect(container.textContent).not.toContain(warning);
  });

  it('invalidates the pending change when the user types again', async () => {
    const edited = await captureEdited();
    await click('+ Transcript');
    await edit(edited + ' More detail.');
    expect(container.textContent).not.toContain(warning);
    await click('✓ Goal');
    expect(container.textContent).toContain('Turning Goal off');
    expect(editor().value).toBe(edited + ' More detail.');
    await click('Regenerate capsule');
    expect(editor().value).not.toContain(transcript);
    expect(editor().value).not.toContain('## Problem / Goal');
  });

  it('keeps an emptied editor editable and protects the deletion', async () => {
    await click('Capture this chat');
    await edit('');
    await click('+ Transcript');
    await click('Keep edits');
    expect(editor().value).toBe('');
    for (const label of ['Copy', 'Export .md', 'Save', '→ Claude']) expect(button(label).disabled).toBe(true);
    await click('+ Transcript');
    await click('Regenerate capsule');
    expect(editor().value).toContain(transcript);
    expect(button('Copy').disabled).toBe(false);
  });

  it('clears pending changes at capture start and blocks conflicting actions until the new capsule is ready', async () => {
    const edited = await captureEdited();
    await click('Save');
    await click('+ Transcript');
    let finishCapture!: (value: Conversation) => void;
    const next = new Promise<Conversation>((resolve) => {
      finishCapture = resolve;
    });
    vi.mocked(tab.askTab).mockReturnValueOnce(next);
    await click('Capture this chat');
    expect(container.textContent).not.toContain(warning);
    expect(editor().value).toBe(edited);
    await edit(edited + ' During capture');
    expect(editor().value).toBe(edited);
    expect(editor().readOnly).toBe(true);
    expect(editor().disabled).toBe(false);
    expect(button('+ Transcript').disabled).toBe(true);
    expect(container.querySelector('p.truncate')?.closest('button')?.disabled).toBe(true);
    await act(async () => finishCapture({ ...conversation, title: 'New project' }));
    expect(editor().readOnly).toBe(false);
    expect(editor().value).toContain('New project');
    expect(editor().value).not.toContain(transcript);
    await click('+ Transcript');
    expect(editor().value).toContain('New project');
    expect(editor().value).toContain(transcript);
    expect(container.textContent).not.toContain(warning);
    const updated = editor().value + note;
    await edit(updated);
    await click('✓ Goal');
    expect(container.textContent).toContain(warning);
    expect(editor().value).toBe(updated);
  });

  it('preserves the previous baseline, edits and provider when capture fails after reading another chat', async () => {
    await click('Capture this chat');
    await click('✓ Decisions');
    const previousSelections = selections();
    const original = editor().value;
    await edit(original + note);
    await click('✓ Goal');
    vi.mocked(tab.askTab).mockResolvedValueOnce({ ...conversation, provider: 'claude' });
    let failSettings!: (error: Error) => void;
    const settings = new Promise<never>((_, reject) => {
      failSettings = reject;
    });
    vi.spyOn(settingsItem, 'getValue').mockReturnValueOnce(settings);
    await click('Capture this chat');
    expect(editor().readOnly).toBe(true);
    expect(editor().value).toBe(original + note);
    await act(async () => failSettings(new Error('Settings unavailable')));
    expect(editor().readOnly).toBe(false);
    expect(container.textContent).toContain('Settings unavailable');
    expect(container.textContent).not.toContain(warning);
    expect(selections()).toEqual(previousSelections);
    expect(button('→ Claude')).toBeDefined();
    expect(editor().value).toBe(original + note);
    await click('+ Transcript');
    expect(container.textContent).toContain(warning);
    await edit(original);
    await click('+ Transcript');
    expect(editor().value).toContain(transcript);
  });

  it('detaches saved history from old modules and starts the next capture clean', async () => {
    const saved = await captureEdited();
    await click('Save');
    await edit('Different draft');
    await click('✓ Goal');
    const history = container.querySelector('p.truncate')!.closest('button')!;
    await act(async () => history.click());
    expect(editor().value).toBe(saved);
    expect(container.textContent).not.toContain(warning);
    expect(selections()).toEqual([]);
    await click('Capture this chat');
    await click('✓ Goal');
    expect(editor().value).not.toContain('## Problem / Goal');
    expect(container.textContent).not.toContain(warning);
  });

  it('clears the prompt across Code Handoff without losing the Chat draft', async () => {
    const edited = await captureEdited();
    await click('+ Transcript');
    await click('Code Handoff');
    expect(container.textContent).not.toContain(warning);
    await click('Chat Handoff');
    expect(container.textContent).not.toContain(warning);
    expect(editor().value).toBe(edited);
    await click('✓ Goal');
    expect(container.textContent).toContain('Turning Goal off');
  });

  it('uses sanitized BYOK output as the baseline and regenerates locally without an extra provider call', async () => {
    vi.spyOn(settingsItem, 'getValue').mockResolvedValue({ ...DEFAULT_SETTINGS, llmProvider: 'openai' });
    const complete = vi.spyOn(llm, 'completeWithSettings').mockResolvedValue({
      mode: 'ai',
      providerUsed: 'OpenAI',
      text: 'Synthetic response sk-' + 'x'.repeat(24),
    });
    await click('Capture this chat');
    const generated = editor().value;
    expect(generated).toBe('Synthetic response [REDACTED_OPENAI_KEY]');
    await edit(generated + note);
    await click('+ Transcript');
    await click('Keep edits');
    expect(container.textContent).toContain('1 sanitized');
    expect(container.textContent).toContain('Capsule Modules (OpenAI)');
    await click('+ Transcript');
    await click('Regenerate capsule');
    expect(editor().value).toContain(transcript);
    expect(container.textContent).toContain('OpenAI (Modules Reconfigured)');
    expect(container.textContent).not.toContain('1 sanitized');
    await click('Capture this chat');
    await click('✓ Transcript');
    expect(editor().value).not.toContain('Synthetic response');
    expect(container.textContent).not.toContain(warning);
    expect(complete).toHaveBeenCalledTimes(2);
  });

  it('copies, exports, saves and transfers the sanitized edit without changing the editor or baseline', async () => {
    vi.useFakeTimers();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const blob = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:synthetic');
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const transfer = vi.spyOn(pendingItem, 'setValue').mockResolvedValue(undefined);
    const open = vi.spyOn(browser.tabs, 'create');
    const edited = await captureEdited();
    const raw = edited + ' sk-' + 'x'.repeat(24);
    const clean = edited + ' [REDACTED_OPENAI_KEY]';
    await edit(raw);
    await click('+ Transcript');
    await click('Keep edits');
    await click('Copy');
    expect(write).toHaveBeenCalledWith(clean);
    await click('Export .md');
    expect(download).toHaveBeenCalledOnce();
    expect(await (blob.mock.calls[0][0] as Blob).text()).toBe(clean);
    await click('Save');
    expect(handoffsItem.setValue).toHaveBeenCalledWith([
      expect.objectContaining({ content: clean, provider: 'chatgpt' }),
    ]);
    await click('→ Claude');
    expect(transfer).toHaveBeenCalledWith(expect.objectContaining({ provider: 'claude', text: clean }));
    expect(open).toHaveBeenCalledWith({ url: 'https://claude.ai/new' });
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith(clean);
    expect(editor().value).toBe(raw);
    await click('✓ Goal');
    expect(container.textContent).toContain(warning);
  });

  it('focuses the safe action first and returns focus to the editor after either choice', async () => {
    await captureEdited();
    for (const label of ['Keep edits', 'Regenerate capsule']) {
      await click('+ Transcript');
      expect(document.activeElement).toBe(button('Keep edits'));
      expect(button(label).tabIndex).toBe(0);
      await click(label);
      expect(document.activeElement).toBe(editor());
    }
  });
});
