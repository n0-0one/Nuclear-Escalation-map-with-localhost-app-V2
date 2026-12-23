// Close up, every vehicle and building is drawn on its own. A depot is only a
// few hundred metres across, so at the zoom where they first appear their
// symbols would sit on top of each other. This moves overlapping symbols apart
// just enough, always the same way for the same zoom, so nothing jumps while
// the map is dragged.

export interface Item {
  id: string;
  /** True position on the map in metres. */
  p: [number, number];
  /** Radius the symbol needs, in screen pixels. */
  r: number;
  /** Where it would like to be, relative to its true position (screen pixels). */
  want?: [number, number];
  /** Heavier items move less. */
  weight?: number;
}

/** Returns each item's offset from its true position, in screen pixels (y down). */
export function spread(items: Item[], ppm: number): Map<string, [number, number]> {
  const n = items.length;
  const x = new Float64Array(n), y = new Float64Array(n), hx = new Float64Array(n), hy = new Float64Array(n);
  // Items that share one spot start as a row, or they could never separate.
  const stacks = new Map<string, number[]>();
  items.forEach((item, i) => {
    const key = `${Math.round(item.p[0] / 4)}:${Math.round(item.p[1] / 4)}:${item.want ? 1 : 0}`;
    (stacks.get(key) ?? stacks.set(key, []).get(key)!).push(i);
  });
  for (const stack of stacks.values()) {
    stack.forEach((i, k) => {
      const item = items[i];
      hx[i] = item.p[0] * ppm + (item.want?.[0] ?? 0) + (k - (stack.length - 1) / 2) * item.r * 2.1;
      hy[i] = -item.p[1] * ppm + (item.want?.[1] ?? 0);
      x[i] = hx[i];
      y[i] = hy[i];
    });
  }
  const cell = 40;
  for (let pass = 0; pass < 24; pass++) {
    const grid = new Map<number, number[]>();
    const keyOf = (cx: number, cy: number) => cx * 73856093 ^ cy * 19349663;
    for (let i = 0; i < n; i++) {
      const key = keyOf(Math.floor(x[i] / cell), Math.floor(y[i] / cell));
      const bucket = grid.get(key);
      if (bucket) bucket.push(i);
      else grid.set(key, [i]);
    }
    let moved = false;
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(x[i] / cell), cy = Math.floor(y[i] / cell);
      for (let gx = cx - 1; gx <= cx + 1; gx++) {
        for (let gy = cy - 1; gy <= cy + 1; gy++) {
          for (const j of grid.get(keyOf(gx, gy)) ?? []) {
            if (j <= i) continue;
            const need = items[i].r + items[j].r;
            let dx = x[j] - x[i], dy = y[j] - y[i];
            let d = Math.hypot(dx, dy);
            if (d >= need - 0.25) continue;
            if (d < 0.01) {
              // exactly on top of each other: part sideways, the same way every time
              dx = 1;
              dy = 0.35;
              d = Math.hypot(dx, dy);
            }
            const wi = items[i].weight ?? 1, wj = items[j].weight ?? 1;
            const push = (need - Math.min(d, need)) / d;
            const share = wj / (wi + wj);
            x[i] -= dx * push * share;
            y[i] -= dy * push * share;
            x[j] += dx * push * (1 - share);
            y[j] += dy * push * (1 - share);
            moved = true;
          }
        }
      }
    }
    if (!moved) break;
    // stay as close to home as the crowd allows
    if (pass < 16) {
      for (let i = 0; i < n; i++) {
        x[i] += (hx[i] - x[i]) * 0.06;
        y[i] += (hy[i] - y[i]) * 0.06;
      }
    }
  }
  const out = new Map<string, [number, number]>();
  items.forEach((item, i) => out.set(item.id, [x[i] - item.p[0] * ppm, y[i] + item.p[1] * ppm]));
  return out;
}
