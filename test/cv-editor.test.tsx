// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { previewCv, saveGeneratedCv } from '../src/renderer/api';
import { CvEditor } from '../src/renderer/pages/profile/CvEditor';
import type { Document } from '../src/shared/contracts';
import type { CvSnapshot } from '../src/shared/contracts/cv';

vi.mock(
  '../src/renderer/api',
  async (load): Promise<object> => ({
    ...(await load<typeof import('../src/renderer/api')>()),
    previewCv: vi.fn(),
    saveGeneratedCv: vi.fn(),
  }),
);

const initial: CvSnapshot = {
  displayName: 'Editor example',
  templateId: 'classic',
  content: { version: 1, summary: 'Original' },
};
const saved: Document = {
  id: '00000000-0000-4000-8000-000000000001',
  category: 'cv',
  originalName: 'Editor example.pdf',
  mediaType: 'application/pdf',
  sizeBytes: 100,
  sha256: 'a'.repeat(64),
  createdAt: '2026-12-21T00:00:00.000Z',
};

let root: Root;
let container: HTMLDivElement;
const onSaved = vi.fn<(document: Document) => void>();
const onClose = vi.fn<() => void>();

async function fill(selector: string, value: string): Promise<void> {
  const field = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    selector,
  )!;
  await act(async (): Promise<void> => {
    Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(field),
      'value',
    )!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function button(label: string): HTMLButtonElement {
  const result = Array.from(container.querySelectorAll('button')).find(
    (element): boolean => element.textContent?.trim() === label,
  );
  expect(result).toBeDefined();
  return result!;
}

async function click(label: string): Promise<void> {
  await act(async (): Promise<void> => button(label).click());
}

async function runPreview(): Promise<void> {
  await act(async (): Promise<void> => {
    vi.runOnlyPendingTimers();
  });
}

function previewHtml(): string | null | undefined {
  return container.querySelector('iframe')?.getAttribute('srcdoc');
}

beforeEach(async (): Promise<void> => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  vi.resetAllMocks();
  vi.mocked(previewCv).mockResolvedValue({ html: 'Preview' });
  // jsdom has no modal top layer; packaged smoke exercises the native dialog.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value: vi.fn() },
    close: { configurable: true, value: vi.fn() },
  });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async (): Promise<void> => {
    root.render(
      <CvEditor
        initialSnapshot={initial}
        templates={[{ id: 'classic', displayName: 'Classic' }]}
        asCopy
        onClose={onClose}
        onSaved={onSaved}
      />,
    );
  });
});

afterEach(async (): Promise<void> => {
  await act(async (): Promise<void> => root.unmount());
  container.remove();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  vi.useRealTimers();
});

it('shows only the current preview, including while an invalid edit is pending', async (): Promise<void> => {
  const slow = Promise.withResolvers<{ html: string }>();
  vi.mocked(previewCv)
    .mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce({ html: 'Latest' });
  await runPreview();
  expect(previewCv).toHaveBeenCalledWith(initial);
  await fill('textarea', 'Latest summary');
  expect(previewHtml()).toBeUndefined();
  await runPreview();
  expect(previewHtml()).toBe('Latest');
  await act(async (): Promise<void> => slow.resolve({ html: 'Stale' }));
  expect(previewHtml()).toBe('Latest');
  await fill('input', '   ');
  await runPreview();
  expect(previewHtml()).toBeUndefined();
  expect(button('Save as new CV').disabled).toBe(true);
  expect(previewCv).toHaveBeenCalledTimes(2);
  expect(saveGeneratedCv).not.toHaveBeenCalled();
});

it('recovers from preview and PDF failures without dropping edits or submitting twice', async (): Promise<void> => {
  const failedSave = Promise.withResolvers<Document>();
  vi.mocked(previewCv).mockRejectedValueOnce(new Error('Renderer unavailable'));
  vi.mocked(saveGeneratedCv)
    .mockReturnValueOnce(failedSave.promise)
    .mockResolvedValueOnce(saved);
  await fill('textarea', 'Working draft');
  await runPreview();
  expect(container.textContent).toContain('Preview unavailable');
  expect(previewHtml()).toBeUndefined();
  await click('Retry preview');
  await runPreview();
  expect(previewHtml()).toBe('Preview');
  await act(async (): Promise<void> => {
    const form = container.querySelector('form')!;
    for (let submit = 0; submit < 2; submit++) {
      form.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    }
  });
  expect(saveGeneratedCv).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain('Generating and saving PDF');
  expect(button('Back to Documents').disabled).toBe(true);
  await act(
    async (): Promise<void> =>
      failedSave.reject(new Error('Printer unavailable')),
  );
  expect(container.textContent).toContain(
    'Could not save CV: Printer unavailable',
  );
  expect(onSaved).not.toHaveBeenCalled();
  const snapshot = {
    ...initial,
    content: { ...initial.content, summary: 'Working draft' },
  };
  expect(saveGeneratedCv).toHaveBeenCalledWith(snapshot);
  await click('Save as new CV');
  expect(saveGeneratedCv).toHaveBeenLastCalledWith(snapshot);
  expect(onSaved).toHaveBeenCalledExactlyOnceWith(saved);
  expect(initial.content.summary).toBe('Original');
});

it('requires confirmation before throwing away unsaved edits', async (): Promise<void> => {
  await fill('textarea', 'Unsaved draft');
  const unload = new Event('beforeunload', { cancelable: true });
  expect(window.dispatchEvent(unload)).toBe(false);
  await click('Back to Documents');
  expect(onClose).not.toHaveBeenCalled();
  await click('Keep editing');
  expect(container.querySelector('textarea')?.value).toBe('Unsaved draft');
  await click('Back to Documents');
  await click('Discard changes');
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(saveGeneratedCv).not.toHaveBeenCalled();
});
