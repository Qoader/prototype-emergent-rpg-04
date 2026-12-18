/**
 * Opt-in frame timing HUD (`?perf`): simulation, Pixi scene update, and GPU
 * submission, averaged over the last 30 frames.
 */
export function createPerfOverlay(host: HTMLElement) {
  const element = document.createElement('pre');
  element.dataset.testid = 'perf-overlay';
  element.style.cssText =
    'position:absolute;right:8px;bottom:8px;margin:0;padding:4px 6px;font:11px monospace;color:#fff3b0;background:#0d1726cc;pointer-events:none;z-index:10';
  host.appendChild(element);
  const totals = { simulate: 0, draw: 0, render: 0, worst: 0, frames: 0 };
  return {
    record(simulate: number, draw: number, render: number) {
      totals.simulate += simulate;
      totals.draw += draw;
      totals.render += render;
      totals.worst = Math.max(totals.worst, simulate + draw + render);
      if (++totals.frames < 30) return;
      const avg = (value: number) => (value / totals.frames).toFixed(2);
      element.textContent = `sim ${avg(totals.simulate)}ms  draw ${avg(totals.draw)}ms  render ${avg(totals.render)}ms  worst ${totals.worst.toFixed(1)}ms`;
      Object.assign(totals, { simulate: 0, draw: 0, render: 0, worst: 0, frames: 0 });
    },
    destroy: () => element.remove()
  };
}
export type PerfOverlay = ReturnType<typeof createPerfOverlay>;
