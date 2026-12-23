"""Compares the level's real roads with the game's map picture.

The game ships two things that should agree and do not quite: the level's road
splines and one 4096 px picture for the in-game map (32-64 m per pixel). This
module splits every road into

* stretches the picture shows, with the picture's own colour and width, so the
  app can redraw them sharp when zoomed in, and
* stretches that exist in the level but are missing from the picture.

Output, one file per map: ``{"shown": [{"c": [r, g, b], "w": metres,
"l": [[x, z, ...], ...]}], "extra": [[x, z, ...], ...]}``.
"""

from __future__ import annotations

import numpy as np

OTHER_COLOUR_M = 2500.0
MIN_EXTRA_M = 500.0  # shorter unseen bits are junction noise, not missing roads


def _along(points: np.ndarray, step: float):
    """Evenly spaced positions along a polyline and the unit normal at each."""
    lengths = np.hypot(*np.diff(points, axis=0).T)
    s = np.concatenate([[0.0], np.cumsum(lengths)])
    if s[-1] < step * 2:
        return None
    t = np.linspace(0.0, s[-1], int(s[-1] / step) + 2)
    x, z = np.interp(t, s, points[:, 0]), np.interp(t, s, points[:, 1])
    dx, dz = np.gradient(x), np.gradient(z)
    n = np.hypot(dx, dz) + 1e-9
    return x, z, -dz / n, dx / n


def _smooth(values: np.ndarray, width: int = 7) -> np.ndarray:
    pad = width // 2
    return np.convolve(np.pad(values, pad, mode="edge"), np.ones(width) / width, "valid")


def _runs(mask: np.ndarray):
    edges = np.flatnonzero(np.diff(np.concatenate([[0], mask.astype(int), [0]])))
    return zip(edges[::2], edges[1::2])


def compare(roads: list, picture: np.ndarray, bounds: list[float], simplify) -> dict:
    """``roads`` as in the reference (``surface``, ``points``); ``picture`` is H x W x 3."""
    height, width = picture.shape[:2]
    image = picture.astype(np.float32)
    x0, z0, x1, z1 = bounds
    mpp = (x1 - x0) / width

    def at(px, py):
        return image[np.clip(np.rint(py).astype(int), 0, height - 1), np.clip(np.rint(px).astype(int), 0, width - 1)]

    traced = []
    centres: dict[str, list] = {}
    for road in roads:
        points = np.array([[p[0], p[2]] for p in road.get("points") or []], float)
        line = _along(points, mpp) if len(points) > 1 else None
        if line is None:
            continue
        x, z, nx, nz = line
        px, py = (x - x0) / mpp - 0.5, (z1 - z) / mpp - 0.5
        surface = "paved" if road.get("surface") == "asphalt" else "dirt"
        traced.append((surface, x, z, nx, nz, px, py))
        centres.setdefault(surface, []).append(at(px, py))
    # Roads are painted in one flat colour per surface: the most common centre colour.
    colours = {}
    for surface, samples in centres.items():
        stacked = np.concatenate(samples)
        bins, inverse, counts = np.unique((stacked // 8).astype(int), axis=0, return_inverse=True, return_counts=True)
        colours[surface] = np.median(stacked[inverse.ravel() == int(np.argmax(counts))], axis=0)

    shown: dict[tuple, dict] = {}
    extra: list[list[int]] = []
    widths: dict[str, list] = {surface: [] for surface in colours}
    pieces = []
    offsets = np.arange(-1.5, 1.51, 0.5)
    for surface, x, z, nx, nz, px, py in traced:
        side = sum(at(px + o * nx, py - o * nz) for o in (-6, -5, 5, 6)) / 4
        across = [at(px + o * nx, py - o * nz) for o in offsets]
        contrast = np.max([np.abs(c - side).sum(axis=1) for c in across], axis=0)
        # which of the map's road colours is painted here, if any
        best, tint = np.full(len(x), 1e9), np.full(len(x), surface, dtype=object)
        for name, colour in colours.items():
            near = np.min([np.abs(c - colour).max(axis=1) for c in across], axis=0)
            tint[near < best] = name
            best = np.minimum(best, near)
        missing = (_smooth(contrast) <= 38) & (_smooth(best) > 14)
        painted = (_smooth(best) <= 14) & ~missing
        for a, b in _runs(painted):
            if b - a < 3:
                continue
            name = max(sorted(set(tint[a:b])), key=list(tint[a:b]).count)
            clearly_other = name != surface and np.abs(colours[name] - colours[surface]).max() > 25
            if clearly_other and (b - a) * mpp < OTHER_COLOUR_M:
                continue  # a dirt road crossing or meeting a paved one: that one is drawn already
            colour = colours[name]
            wide = np.arange(-4, 4.01, 0.5)
            hit = np.array([np.abs(at(px[a:b] + o * nx[a:b], py[a:b] - o * nz[a:b]) - colour).max(axis=1) <= 20 for o in wide])
            widths[name].append(hit.sum(axis=0) * 0.5)
            pieces.append((name, np.column_stack([x[max(0, a - 1):b + 1], z[max(0, a - 1):b + 1]])))
        for a, b in _runs(missing):
            if (b - a) * mpp >= MIN_EXTRA_M:
                extra.append(_flat(np.column_stack([x[max(0, a - 1):b + 1], z[max(0, a - 1):b + 1]]), simplify))
    for name, line in pieces:
        entry = shown.setdefault(name, {
            "c": [int(round(v)) for v in colours[name]],
            "w": round(float(np.median(np.concatenate(widths[name]))) * mpp, 1),
            "l": [],
        })
        entry["l"].append(_flat(line, simplify))
    return {"shown": [shown[name] for name in sorted(shown)], "extra": extra}


def _flat(line: np.ndarray, simplify) -> list[int]:
    kept = simplify([(float(x), 0.0, float(z)) for x, z in line], 3.0)
    return [round(v) for x, _, z in kept for v in (x, z)]
