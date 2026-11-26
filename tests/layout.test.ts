import { describe, it, expect } from 'vitest';
import { PaneBounds, ProviderId } from '../src/shared/types';

function computePaneLayout(
  providers: ProviderId[],
  containerBounds: { width: number; height: number; left: number; top: number }
): Record<ProviderId, PaneBounds> {
  const count = providers.length;
  const result: Record<string, PaneBounds> = {};
  if (count === 0) return result as Record<ProviderId, PaneBounds>;

  const columnWidth = Math.floor(containerBounds.width / count);

  providers.forEach((p, idx) => {
    const isLast = idx === count - 1;
    const x = containerBounds.left + idx * columnWidth;
    const width = isLast ? containerBounds.width - idx * columnWidth : columnWidth;

    result[p] = {
      x,
      y: containerBounds.top,
      width,
      height: containerBounds.height
    };
  });

  return result as Record<ProviderId, PaneBounds>;
}

describe('Pane Layout Coordinate Computation', () => {
  const viewport = { left: 260, top: 56, width: 1200, height: 800 };

  it('computes 0 panes cleanly for blank initial workspace', () => {
    const layout = computePaneLayout([], viewport);
    expect(layout).toEqual({});
  });

  it('computes 1 pane full-width bounds without overlap', () => {
    const layout = computePaneLayout(['chatgpt'], viewport);
    expect(layout.chatgpt).toEqual({
      x: 260,
      y: 56,
      width: 1200,
      height: 800
    });
  });

  it('computes 2 panes equally split with zero overlap', () => {
    const layout = computePaneLayout(['chatgpt', 'claude'], viewport);
    expect(layout.chatgpt).toEqual({
      x: 260,
      y: 56,
      width: 600,
      height: 800
    });
    expect(layout.claude).toEqual({
      x: 860,
      y: 56,
      width: 600,
      height: 800
    });

    // Check no horizontal overlap
    expect(layout.chatgpt.x + layout.chatgpt.width).toBe(layout.claude.x);
    expect(layout.claude.x + layout.claude.width).toBe(viewport.left + viewport.width);
  });

  it('computes 3 panes equally split with exact width coverage', () => {
    const layout = computePaneLayout(['chatgpt', 'claude', 'gemini'], viewport);
    expect(layout.chatgpt.width).toBe(400);
    expect(layout.claude.width).toBe(400);
    expect(layout.gemini.width).toBe(400);

    expect(layout.chatgpt.x).toBe(260);
    expect(layout.claude.x).toBe(660);
    expect(layout.gemini.x).toBe(1060);

    // Sum of widths equals viewport width
    const totalWidth = layout.chatgpt.width + layout.claude.width + layout.gemini.width;
    expect(totalWidth).toBe(viewport.width);
  });

  it('handles irregular widths smoothly with remainder distribution', () => {
    const oddViewport = { left: 0, top: 0, width: 1000, height: 600 };
    const layout = computePaneLayout(['chatgpt', 'claude', 'gemini'], oddViewport);

    expect(layout.chatgpt.width).toBe(333);
    expect(layout.claude.width).toBe(333);
    expect(layout.gemini.width).toBe(334); // accounts for rounding remainder

    expect(layout.chatgpt.x + layout.chatgpt.width).toBe(layout.claude.x);
    expect(layout.claude.x + layout.claude.width).toBe(layout.gemini.x);
    expect(layout.gemini.x + layout.gemini.width).toBe(1000);
  });
});
