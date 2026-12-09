import { describe, expect, it, vi } from 'vitest';
import { acquireSingleInstance, type SingleInstanceApp, type SingleInstanceWindow } from './single-instance.js';

function fakeApp(lock: boolean) {
  let secondInstance: (() => void) | undefined;
  const quit = vi.fn();
  const on = vi.fn((event: string, listener: () => void) => {
    if (event === 'second-instance') secondInstance = listener;
  });
  const app = {
    requestSingleInstanceLock: vi.fn(() => lock),
    quit,
    on,
  } as unknown as SingleInstanceApp;
  return { app, quit, on, emitSecondInstance: () => secondInstance?.() };
}

function fakeWindow() {
  return {
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => true),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
  } satisfies SingleInstanceWindow;
}

describe('single instance', () => {
  it('quits the second process without initializing another runtime', () => {
    const { app, quit, on } = fakeApp(false);
    expect(acquireSingleInstance(app, () => null)).toBe(false);
    expect(quit).toHaveBeenCalledOnce();
    expect(on).not.toHaveBeenCalled();
  });

  it('restores and focuses the existing window when a second launch is requested', () => {
    const { app, emitSecondInstance } = fakeApp(true);
    const window = fakeWindow();
    expect(acquireSingleInstance(app, () => window)).toBe(true);
    emitSecondInstance();
    expect(window.restore).toHaveBeenCalledOnce();
    expect(window.show).toHaveBeenCalledOnce();
    expect(window.focus).toHaveBeenCalledOnce();
  });

  it('ignores second launch events after the main window is destroyed', () => {
    const { app, emitSecondInstance } = fakeApp(true);
    const window = fakeWindow();
    window.isDestroyed.mockReturnValue(true);
    acquireSingleInstance(app, () => window);
    emitSecondInstance();
    expect(window.restore).not.toHaveBeenCalled();
    expect(window.focus).not.toHaveBeenCalled();
  });
});
