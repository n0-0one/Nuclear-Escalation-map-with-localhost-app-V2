// The map. Two stacked canvases: the picture and grid (redrawn only when
// the camera moves) and everything live on top (redrawn when data changes).
// Nothing animates unless an alert is on screen, so an idle map costs no CPU.

import { useEffect, useRef } from "preact/hooks";
import { effect } from "@preact/signals";
import { packJson, packUrl } from "../transport";
import { convoysShown, core, crowds, enemyTeam, eraIndex, focusOn, focusRequest, hoverAt, hovered, hoveredBuilding, hoveredCluster, hoveredConvoy, hoveredUnit, isLive, level, prefs, selected, setPref, siteName, siteShown, siteStates, snapshot, variant, view } from "../store";
import { buildingIcon, iconBitmap, iconVersion, loadIcons, SITE_ICON } from "./icons";
import type { Level, RoadLines, Site } from "../types";
import { spread, type Item } from "./spread";
import { clearCover, coverCanvas, coverVersion, loadTerrain, requestCover, terrainReady } from "./cover";
import { COLOR, FONT, drawChevron, drawRunwayMark, drawSite, drawSiteMarks, isMinor, label, rgba, sideColor } from "./symbols";

interface Camera { x: number; z: number; ppm: number }

/** Map picture, toned for the map, plus smaller copies for sharp zoomed-out drawing. */
interface Artwork { id: string; src: string; light: number; mips: (ImageBitmap | HTMLCanvasElement)[] }

/** Closer than this (screen pixels per metre), every vehicle and building is drawn on its own. */
export const DETAIL_PPM = 0.1;
/** Symbol size close up: grows from `small` where vehicles first appear to `full` a little closer in. */
const closeUp = (ppm: number, small: number, full: number) => Math.round(small + (full - small) * Math.min(1, Math.max(0, (ppm - DETAIL_PPM) / 0.2)));

/** Gamma exponent of the map picture: 1 in the middle of the slider, i.e. the game's own picture. */
const gammaOf = (light: number) => 1 + (0.5 - light) * 0.8;
/** Canvas filter for the map picture: none at the default, the picture exactly as the game draws it. */
const toneOf = (light: number) => (Math.abs(light - 0.5) < 0.01 ? "none" : `url(#ntl-map-tone) brightness(${(1 + (light - 0.5) * 0.5).toFixed(3)})`);

async function loadArtwork(l: Level, light: number): Promise<Artwork | null> {
  if (!l.image && !l.image_url) return null;
  const image = new Image();
  image.decoding = "async";
  image.crossOrigin = "anonymous";
  image.src = l.image_url ?? packUrl(`levels/${l.image}`);
  await image.decode();
  const mips: HTMLCanvasElement[] = [];
  let size = image.naturalWidth;
  let source: CanvasImageSource = image;
  for (let i = 0; i < 3 && size >= 512; i++) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    // The game's picture as it is, unless the slider asks for darker or lighter.
    if (i === 0) ctx.filter = toneOf(light);
    ctx.drawImage(source, 0, 0, size, size);
    mips.push(canvas);
    source = canvas;
    size = Math.floor(size / 2);
  }
  return { id: l.id, src: l.image_url ?? l.image ?? "", light, mips };
}

/** Close up, a site keeps its own symbol above its vehicles, unless it is only one vehicle. */
const hasOwnSymbol = (site: Site, total: number) =>
  site.cat === "airfield" || site.cat === "ship" || (!isMinor(site.cat) && (total > 1 || (total > 0 && !!site.bld?.length)));

export function reachOf(unitId: string): number {
  const spec = core.value?.units[unitId];
  return spec ? spec.eng ?? spec.ai_eng ?? spec.gun ?? 0 : 0;
}

export function MapView({ onCursor }: { onCursor?: (world: [number, number] | null) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const baseRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const host = wrap.current!, base = baseRef.current!, live = liveRef.current!;
    const bctx = base.getContext("2d", { alpha: false })!;
    const lctx = live.getContext("2d")!;
    const scratch = document.createElement("canvas");
    const sctx = scratch.getContext("2d")!;
    const cam: Camera = { x: 0, z: 0, ppm: 0.004 };
    let width = 1, height = 1, dpr = 1;
    let art: Artwork | null = null;
    let fitted = "", loadingArt = "";
    let baseDirty = true, liveDirty = true, frame = 0;
    /** Sites merged into one symbol at the last paint: anchor site, its members and where it was drawn. */
    let clusters: { si: number; members: number[]; x: number; y: number }[] = [];
    /** Close-up layout: how far each symbol sits from its true position, so that none overlap.
     *  Ids: "u:site:slot" vehicles, "b:site:index" buildings, "s:site" the site itself. */
    let layout = new Map<string, [number, number]>();
    let layoutKey = "";
    const spotOf = (id: string, p: readonly [number, number]): [number, number] => {
      const offset = layout.get(id);
      return [sx(p[0]) + (offset?.[0] ?? 0), sy(p[1]) + (offset?.[1] ?? 0)];
    };
    /** Roads for drawing, with a bounding box each so off-screen ones cost nothing. */
    interface Line { pts: number[]; box: [number, number, number, number] }
    let lines: { id: string; shown: { c: [number, number, number]; w: number; lines: Line[] }[]; extra: Line[] } | null = null;
    let loadingLines = "";

    const sx = (wx: number) => (wx - cam.x) * cam.ppm + width / 2;
    const sy = (wz: number) => (cam.z - wz) * cam.ppm + height / 2;
    const toWorld = (px: number, py: number): [number, number] => [(px - width / 2) / cam.ppm + cam.x, cam.z - (py - height / 2) / cam.ppm];

    const saveCamera = () => {
      const l = level.value;
      if (!l) return;
      try {
        localStorage.setItem(`ntl.camera.${l.id}`, JSON.stringify([Math.round(cam.x), Math.round(cam.z), cam.ppm]));
      } catch {
        /* storage unavailable */
      }
    };
    let saveTimer = 0;
    const saveSoon = () => {
      clearTimeout(saveTimer);
      saveTimer = window.setTimeout(saveCamera, 600);
    };
    const restoreCamera = (l: Level): boolean => {
      try {
        const saved = JSON.parse(localStorage.getItem(`ntl.camera.${l.id}`) || "null");
        if (Array.isArray(saved) && saved.length === 3 && saved.every((n) => Number.isFinite(n))) {
          [cam.x, cam.z, cam.ppm] = saved;
          return true;
        }
      } catch {
        /* nothing saved */
      }
      return false;
    };
    const fit = (l: Level) => {
      const [x0, z0, x1, z1] = l.bounds;
      cam.x = (x0 + x1) / 2;
      cam.z = (z0 + z1) / 2;
      cam.ppm = (Math.min(width, height) / Math.max(x1 - x0, z1 - z0)) * 2.4;
      // start on the part of the map where the action is
      const v = variant.value;
      if (v && v.sites.length) {
        const xs = v.sites.map((s) => s.p[0]), zs = v.sites.map((s) => s.p[1]);
        const [ax, bx, az, bz] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
        cam.x = (ax + bx) / 2;
        cam.z = (az + bz) / 2;
        cam.ppm = Math.min(width / (bx - ax + 12000), height / (bz - az + 12000));
      }
    };
    const clamp = () => {
      const l = level.value;
      if (!l) return;
      const span = Math.max(l.bounds[2] - l.bounds[0], l.bounds[3] - l.bounds[1]);
      cam.ppm = Math.min(1.2, Math.max((Math.min(width, height) / span) * 0.8, cam.ppm));
      cam.x = Math.min(l.bounds[2], Math.max(l.bounds[0], cam.x));
      cam.z = Math.min(l.bounds[3], Math.max(l.bounds[1], cam.z));
    };
    const invalidate = (all = false) => {
      if (all) baseDirty = true;
      liveDirty = true;
      if (!frame) frame = requestAnimationFrame(paint);
    };

    const resize = () => {
      const rect = host.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      dpr = Math.min(2, window.devicePixelRatio || 1);
      for (const canvas of [base, live]) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      invalidate(true);
    };

    // ------------------------------------------------------------ drawing
    const paintBase = () => {
      const l = level.value;
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bctx.fillStyle = "#101012";
      bctx.fillRect(0, 0, width, height);
      if (!l) return;
      const [x0, z0, x1, z1] = l.bounds;
      const left = sx(x0), top = sy(z1), w = (x1 - x0) * cam.ppm, h = (z1 - z0) * cam.ppm;
      if (art && art.id === l.id) {
        const scale = w / art.mips[0].width;
        const mip = scale < 0.3 && art.mips[2] ? art.mips[2] : scale < 0.6 && art.mips[1] ? art.mips[1] : art.mips[0];
        bctx.imageSmoothingQuality = "high";
        bctx.drawImage(mip, left, top, w, h);
      } else {
        bctx.fillStyle = "#14181a";
        bctx.fillRect(left, top, w, h);
      }
      if (lines && lines.id === l.id && art && art.id === l.id) paintRoads(l, w / art.mips[0].width);
      if (prefs.value.layers.grid && l.grid_step) {
        const [gx, gz] = l.grid_step;
        bctx.strokeStyle = "rgba(233,236,238,0.10)";
        bctx.lineWidth = 1;
        bctx.beginPath();
        for (let x = x0, i = 0; x <= x1 + 1; x += gx, i++) {
          const px = Math.round(sx(x)) + 0.5;
          bctx.moveTo(px, top);
          bctx.lineTo(px, top + h);
        }
        for (let z = z1; z >= z0 - 1; z -= gz) {
          const py = Math.round(sy(z)) + 0.5;
          bctx.moveTo(left, py);
          bctx.lineTo(left + w, py);
        }
        bctx.stroke();
        if (gx * cam.ppm > 46) {
          bctx.font = `600 11px ${FONT}`;
          bctx.fillStyle = "rgba(242,242,247,0.3)";
          bctx.textBaseline = "top";
          for (let x = x0, i = 0; x < x1; x += gx, i++) {
            for (let z = z1, j = 0; z > z0; z -= gz, j++) {
              const px = sx(x), py = sy(z);
              if (px > -60 && px < width && py > -20 && py < height && j < 26) bctx.fillText(`${String.fromCharCode(65 + j)}${i + 1}`, px + 4, py + 3);
            }
          }
        }
      }
      bctx.strokeStyle = "rgba(233,236,238,0.25)";
      bctx.strokeRect(Math.round(left) + 0.5, Math.round(top) + 0.5, w, h);
    };

    /** Draws a set of roads as one path. */
    const traceRoads = (set: Line[]) => {
      const [wx0, wz1] = toWorld(-60, -60), [wx1, wz0] = toWorld(width + 60, height + 60);
      bctx.beginPath();
      for (const { pts, box } of set) {
        if (box[2] < wx0 || box[0] > wx1 || box[3] < wz0 || box[1] > wz1) continue;
        bctx.moveTo(sx(pts[0]), sy(pts[1]));
        for (let i = 2; i + 1 < pts.length; i += 2) bctx.lineTo(sx(pts[i]), sy(pts[i + 1]));
      }
    };
    /**
     * The game's map picture has 32-64 m per pixel, so close up its roads turn
     * into staircases. They are redrawn from the level's road network in the
     * picture's own colour and width. Roads the picture leaves out follow as
     * thin dashed tracks.
     */
    const paintRoads = (l: Level, scale: number) => {
      const light = prefs.value.mapLight, tone = (v: number) => Math.round(255 * Math.min(1, (v / 255) ** gammaOf(light) * (1 + (light - 0.5) * 0.5)));
      const metres = (l.bounds[2] - l.bounds[0]) / art!.mips[0].width;
      bctx.save();
      bctx.lineJoin = "round";
      if (scale > 1.3) {
        bctx.lineCap = "round";
        bctx.globalAlpha = Math.min(1, (scale - 1.3) / 0.8);
        for (const kind of lines!.shown) {
          traceRoads(kind.lines);
          bctx.strokeStyle = `rgb(${tone(kind.c[0])}, ${tone(kind.c[1])}, ${tone(kind.c[2])})`;
          // a little wider than drawn, to cover the picture's steps
          bctx.lineWidth = (kind.w + metres * 0.5) * cam.ppm;
          bctx.stroke();
        }
        bctx.globalAlpha = 1;
      }
      if (prefs.value.layers.tracks && lines!.extra.length) {
        const soft = Math.min(1, Math.max(0.45, scale / 2));
        const width = Math.min(5, Math.max(1, 26 * cam.ppm));
        bctx.lineCap = "butt";
        traceRoads(lines!.extra);
        bctx.strokeStyle = `rgba(28, 24, 18, ${0.5 * soft})`;
        bctx.lineWidth = width + 1.6;
        bctx.stroke();
        bctx.setLineDash([Math.max(4, width * 2.6), Math.max(2.5, width * 1.4)]);
        bctx.strokeStyle = `rgba(214, 192, 148, ${0.95 * soft})`;
        bctx.lineWidth = width;
        bctx.stroke();
        bctx.setLineDash([]);
      }
      bctx.restore();
    };

    const polyline = (ctx: CanvasRenderingContext2D, flat: number[]) => {
      ctx.beginPath();
      for (let i = 0; i + 1 < flat.length; i += 2) {
        if (i === 0) ctx.moveTo(sx(flat[i]), sy(flat[i + 1]));
        else ctx.lineTo(sx(flat[i]), sy(flat[i + 1]));
      }
    };

    const paintLive = (time: number) => {
      const ctx = lctx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = "butt"; // symbols set round ends; runways and dashes need square ones
      ctx.lineJoin = "miter";
      const v = variant.value, c = core.value, l = level.value;
      if (!v || !c || !l) return false;
      const layers = prefs.value.layers;
      const bit = eraIndex.value;
      const enemy = enemyTeam.value;
      const states = siteStates.value;
      const snap = isLive.value ? snapshot.value : null;
      // units a reported kill can still be: site -> slots
      const suspects = new Map<number, Set<number>>();
      for (const sus of snap?.suspects ?? []) for (const [si, slot] of sus.units) (suspects.get(si) ?? suspects.set(si, new Set()).get(si)!).add(slot);
      const maybeMark = (x: number, y: number) => {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, 6.5, 0, Math.PI * 2);
        ctx.fillStyle = COLOR.amber;
        ctx.fill();
        ctx.fillStyle = COLOR.panel;
        ctx.font = "700 10px -apple-system, system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("?", x, y + 0.5);
        ctx.restore();
      };
      /** The site the user is looking at: under the pointer, one of its vehicles, or selected. */
      const inFocus = (si: number) => si === hovered.value || si === selected.value || hoveredUnit.value?.site === si;
      const onScreen = (x: number, y: number, pad = 40) => x > -pad && y > -pad && x < width + pad && y < height + pad;
      const detail = cam.ppm > DETAIL_PPM; // individual vehicles and buildings get room of their own
      const showConvoys = convoysShown.value, enemyOnly = prefs.value.enemyOnly;
      let animating = false;

      // --- where air defences can actually see an aircraft, terrain included
      const cover = layers.cover && terrainReady.value === l.id ? coverCanvas() : null;
      if (cover && cover.width > 1) {
        const [bx0, bz0, bx1, bz1] = l.bounds;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(cover, sx(bx0), sy(bz1), (bx1 - bx0) * cam.ppm, (bz1 - bz0) * cam.ppm);
      }

      // --- weapon reach of live air defences, merged into one envelope per side
      if (layers.rings) {
        const groups: Record<string, { x: number; y: number; r: number; minor: boolean; si: number }[]> = { enemy: [], friendly: [] };
        v.sites.forEach((site, si) => {
          const state = states.get(si);
          const isEnemy = (state?.owner ?? site.team) === enemy;
          if (!siteShown(site, si)) return;
          if (site.moves && site.cat !== "ship") return;
          if (state?.ship?.destroyed) return;
          let reach = 0, radar = 0;
          site.units.forEach((u, slot) => {
            if (!((u.e >> bit) & 1)) return;
            if (state?.units.get(slot)?.[0] === "destroyed") return;
            reach = Math.max(reach, reachOf(u.u), u.tr ?? 0);
            radar = Math.max(radar, c.units[u.u]?.det ?? 0);
          });
          const here = state?.p ?? site.p;
          const px = sx(here[0]), py = sy(here[1]);
          if (reach > 0) {
            const r = reach * cam.ppm;
            if (!(px + r < 0 || py + r < 0 || px - r > width || py - r > height)) {
              groups[isEnemy ? "enemy" : "friendly"].push({ x: px, y: py, r, minor: isMinor(site.cat), si });
            }
          }
          if (layers.radar && radar > 0 && isEnemy) {
            ctx.beginPath();
            ctx.arc(px, py, radar * cam.ppm, 0, Math.PI * 2);
            ctx.strokeStyle = rgba(COLOR.unknown, 0.2);
            ctx.lineWidth = 1;
            ctx.setLineDash([2, 6]);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        });
        for (const key of ["friendly", "enemy"] as const) {
          const circles = groups[key];
          if (!circles.length) continue;
          const color = sideColor(key === "enemy");
          if (scratch.width !== live.width || scratch.height !== live.height) {
            scratch.width = live.width;
            scratch.height = live.height;
          }
          // Outline of the union: stroke every circle, then erase the insides.
          sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          sctx.globalCompositeOperation = "source-over";
          sctx.clearRect(0, 0, width, height);
          sctx.strokeStyle = color;
          sctx.lineWidth = 3;
          for (const circle of circles) {
            sctx.beginPath();
            sctx.arc(circle.x, circle.y, circle.r, 0, Math.PI * 2);
            sctx.stroke();
          }
          sctx.globalCompositeOperation = "destination-out";
          for (const circle of circles) {
            sctx.beginPath();
            sctx.arc(circle.x, circle.y, Math.max(0, circle.r - 0.75), 0, Math.PI * 2);
            sctx.fill();
          }
          // The covered area as one flat tint (overlaps do not add up).
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalAlpha = key === "enemy" ? 0.8 : 0.4;
          ctx.drawImage(scratch, 0, 0);
          sctx.globalCompositeOperation = "source-over";
          sctx.clearRect(0, 0, width, height);
          sctx.fillStyle = color;
          for (const circle of circles) {
            sctx.beginPath();
            sctx.arc(circle.x, circle.y, circle.r, 0, Math.PI * 2);
            sctx.fill();
          }
          ctx.globalAlpha = key === "enemy" ? 0.09 : 0.035;
          if (!(cover && key === "enemy")) ctx.drawImage(scratch, 0, 0);
          ctx.restore();
          // The site under the cursor or selected shows its own ring.
          for (const circle of circles) {
            if (circle.si !== selected.value && circle.si !== hovered.value) continue;
            ctx.beginPath();
            ctx.arc(circle.x, circle.y, circle.r, 0, Math.PI * 2);
            ctx.strokeStyle = rgba(color, 0.9);
            ctx.lineWidth = 1.5;
            ctx.setLineDash(circle.minor ? [3, 4] : []);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }
      }

      // --- runways and ship routes
      for (const site of v.sites) {
        const color = sideColor((states.get(v.sites.indexOf(site))?.owner ?? site.team) === enemy);
        for (const rw of siteShown(site) ? site.rw ?? [] : []) {
          ctx.beginPath();
          ctx.moveTo(sx(rw[0]), sy(rw[1]));
          ctx.lineTo(sx(rw[2]), sy(rw[3]));
          if (site.cat === "airfield") {
            ctx.strokeStyle = rgba(color, 0.85);
            ctx.lineWidth = Math.max(2, rw[4] * cam.ppm);
            ctx.stroke();
            continue;
          }
          // a depot's concrete pad (the game stores it like a runway): a faint footprint, close up only
          if (rw[4] * cam.ppm < 14) continue;
          const dx = rw[2] - rw[0], dz = rw[3] - rw[1], len = Math.hypot(dx, dz) || 1;
          const nx = (-dz / len) * (rw[4] / 2), nz = (dx / len) * (rw[4] / 2);
          ctx.beginPath();
          ctx.moveTo(sx(rw[0] + nx), sy(rw[1] + nz));
          ctx.lineTo(sx(rw[2] + nx), sy(rw[3] + nz));
          ctx.lineTo(sx(rw[2] - nx), sy(rw[3] - nz));
          ctx.lineTo(sx(rw[0] - nx), sy(rw[1] - nz));
          ctx.closePath();
          ctx.fillStyle = rgba(color, 0.1);
          ctx.fill();
          ctx.strokeStyle = rgba(color, 0.45);
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (site.route && inFocus(v.sites.indexOf(site)) && siteShown(site) && site.units.some((u) => (u.e >> bit) & 1)) {
          polyline(ctx, site.route.pts);
          if (site.route.closed) ctx.closePath();
          ctx.strokeStyle = rgba(color, 0.3);
          ctx.lineWidth = 1;
          ctx.setLineDash([6, 5]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // --- convoy roads ahead and uncertainty bands
      if (snap && showConvoys) {
        for (const convoy of snap.convoys) {
          if (!convoy.enemy && enemyOnly) continue;
          const color = sideColor(convoy.enemy);
          if (convoy.ahead.length >= 4 && (layers.routes || convoy.id === hoveredConvoy.value)) {
            const lit = convoy.id === hoveredConvoy.value;
            polyline(ctx, convoy.ahead);
            ctx.strokeStyle = rgba(color, lit ? 0.9 : convoy.state === "scheduled" ? 0.25 : 0.5);
            ctx.lineWidth = lit ? 2.25 : 1.25;
            ctx.setLineDash(lit ? [7, 4] : [2, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          if (convoy.band.length >= 4 && convoy.enemy) {
            polyline(ctx, convoy.band);
            ctx.strokeStyle = rgba(COLOR.amber, convoy.state === "scheduled" ? 0.2 : 0.38);
            ctx.lineWidth = 9;
            ctx.lineCap = "round";
            ctx.stroke();
            ctx.lineCap = "butt";
          }
        }
      }

      // --- alerts: a column at a site, and many vehicles in one place
      if (snap) {
        /** A slow breath, not a flash: noticeable without pulling the eye off the game. */
        const glow = (px: number, py: number, r: number, tone: string, strong: boolean, dashed: boolean, text: string) => {
          const pulse = 0.5 + 0.5 * Math.sin(time / (strong ? 420 : 900));
          // big on screen = fainter, so a close-up is not drowned in colour
          const k = Math.min(1, 70 / r);
          const fill = ctx.createRadialGradient(px, py, 0, px, py, r * 1.6);
          fill.addColorStop(0, rgba(tone, ((strong ? 0.34 : 0.16) + pulse * 0.12) * k));
          fill.addColorStop(0.62, rgba(tone, (0.1 + pulse * 0.06) * k));
          fill.addColorStop(1, rgba(tone, 0));
          ctx.fillStyle = fill;
          ctx.beginPath();
          ctx.arc(px, py, r * 1.6, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.strokeStyle = rgba(tone, 0.75);
          ctx.lineWidth = 1.5;
          ctx.setLineDash(dashed ? [5, 4] : []);
          ctx.stroke();
          ctx.setLineDash([]);
          label(ctx, text, px, py - r - 15, tone, 11);
        };
        for (const alert of snap.alerts) {
          const px = sx(alert.p[0]), py = sy(alert.p[1]), r = Math.max(alert.r * cam.ppm, 16);
          if (!onScreen(px, py, r)) continue;
          animating = true;
          const text = alert.phase === "now" ? `${alert.count} vehicles` : `in ${Math.floor(alert.eta_s / 60)}:${String(Math.round(alert.eta_s % 60)).padStart(2, "0")}`;
          glow(px, py, r, alert.kind === "stack" ? COLOR.amber : COLOR.hostile, alert.phase === "now", alert.phase !== "now", text);
        }
        for (const crowd of crowds.value) {
          // a column already glowing at this site says the same
          if (snap.alerts.some((a) => a.phase === "now" && Math.hypot(a.p[0] - crowd.p[0], a.p[1] - crowd.p[1]) < crowd.r * 2)) continue;
          const px = sx(crowd.p[0]), py = sy(crowd.p[1]), r = Math.max(crowd.r * cam.ppm, 16);
          if (!onScreen(px, py, r)) continue;
          animating = true;
          glow(px, py, r, COLOR.amber, true, false, `${crowd.count} vehicles`);
        }
      }

      // --- sites
      const style = prefs.value.iconStyle;
      const order = v.sites.map((_, i) => i).sort((a, b) => Number(isMinor(v.sites[b].cat)) - Number(isMinor(v.sites[a].cat)));
      const labelZoom = cam.ppm > 0.012;
      const hoverUnit = hoveredUnit.value;
      /** Draws one game symbol centred at x, y; false while it is still loading. */
      const symbol = (type: string, x: number, y: number, size: number, isEnemy: boolean, dead: boolean) => {
        if (style === "simple") return false;
        const bitmap = iconBitmap(style, type, isEnemy, dead, size, dpr);
        if (!bitmap) return false;
        const w = bitmap.width / dpr, h = bitmap.height / dpr;
        ctx.drawImage(bitmap, Math.round(x - w / 2), Math.round(y - h / 2), w, h);
        return true;
      };
      /** A symbol moved out of a crowd stays tied to its real place. */
      const leader = (x: number, y: number, tx: number, ty: number) => {
        if (Math.hypot(tx - x, ty - y) < 11) return;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(tx, ty);
        ctx.strokeStyle = rgba(COLOR.ink, 0.4);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = rgba(COLOR.ink, 0.7);
        ctx.fill();
      };
      const cross = (x: number, y: number, r: number) => {
        ctx.beginPath();
        ctx.moveTo(x - r, y - r);
        ctx.lineTo(x + r, y + r);
        ctx.moveTo(x + r, y - r);
        ctx.lineTo(x - r, y + r);
        ctx.strokeStyle = COLOR.hostile;
        ctx.lineWidth = 2.25;
        ctx.stroke();
      };
      // At a distance, sites that would overlap merge into one symbol with a count;
      // they come apart as you zoom in.
      const merged = new Map<number, number[]>();
      const hidden = new Set<number>();
      clusters = [];
      if (!detail) {
        const weight = (si: number) => {
          const site = v.sites[si], state = states.get(si)!;
          // a coastal battery is shown by a launcher, not by its air-defence escort
          const escort = site.cat === "coastal" && /_aa$/.test(site.id) ? -50 : 0;
          return (isMinor(site.cat) ? 0 : 1000) + (si === selected.value ? 500 : 0) + (state.owner === enemy ? 100 : 0) + state.total + escort;
        };
        const drawable = order.filter((si) => {
          const site = v.sites[si], state = states.get(si);
          if (site.cat === "radar_pad" || !siteShown(site, si) || !state || (state.total === 0 && site.cat !== "airfield")) return false;
          return onScreen(sx(state.p[0]), sy(state.p[1]));
        });
        drawable.sort((a, b) => weight(b) - weight(a));
        for (const si of drawable) {
          const state = states.get(si)!;
          const x = sx(state.p[0]), y = sy(state.p[1]);
          const near = clusters.find((cl) => Math.hypot(cl.x - x, cl.y - y) < 26);
          if (near) {
            near.members.push(si);
            hidden.add(si);
          } else {
            clusters.push({ si, members: [si], x, y });
          }
        }
        for (const cl of clusters) merged.set(cl.si, cl.members);
      }
      const clusterHover = hoveredCluster.value;
      const unitSize = closeUp(cam.ppm, 17, 22), buildingSize = closeUp(cam.ppm, 21, 26), siteSize = closeUp(cam.ppm, 23, 28);
      if (detail) {
        const key = `${l.id}:${v.id}:${bit}:${cam.ppm.toPrecision(5)}:${prefs.value.show.join()}:${enemyOnly ? enemy : 0}`;
        if (key !== layoutKey) {
          layoutKey = key;
          const items: Item[] = [];
          // launchers before escorts, so a battery reads left to right
          const last = (si: number, u: string) => Number(/_aa$/.test(v.sites[si].id) || c.units[u]?.it === "spaa");
          for (const si of [...order].sort((a, b) => a - b)) {
            const site = v.sites[si], state = states.get(si);
            if (site.cat === "radar_pad" || !siteShown(site, si) || !state || site.cat === "ship") continue;
            site.units.forEach((u, slot) => (u.e >> bit) & 1 && items.push({ id: `u:${si}:${slot}`, p: u.p, r: unitSize / 2 + 0.5, weight: last(si, u.u) ? 0.9 : 1 }));
            (site.bld ?? []).forEach((b, index) => (b.e >> bit) & 1 && items.push({ id: `b:${si}:${index}`, p: b.p, r: buildingSize / 2, weight: 3 }));
            if (hasOwnSymbol(site, state.total)) items.push({ id: `s:${si}`, p: site.p, r: siteSize / 2, want: site.cat === "airfield" ? undefined : [0, -siteSize * 1.05], weight: site.cat === "airfield" ? 6 : 2 });
          }
          items.sort((a, b) => (a.weight === 0.9 ? 1 : 0) - (b.weight === 0.9 ? 1 : 0));
          layout = spread(items, cam.ppm);
        }
      }
      for (const si of order) {
        const site = v.sites[si];
        if (site.cat === "radar_pad" || !siteShown(site, si) || hidden.has(si)) continue;
        const state = states.get(si)!;
        if (state.total === 0 && site.cat !== "airfield") continue;
        const isEnemy = state.owner === enemy;
        const px = sx(state.p[0]), py = sy(state.p[1]);
        const out = state.destroyed || state.disarmed;
        // close up, a site's vehicles can be on screen while its middle is not
        if (!onScreen(px, py, detail ? 2500 * cam.ppm : 40)) continue;
        const minor = isMinor(site.cat);
        const size = (minor ? 6.5 : 11) * (detail ? 0.85 : 1);
        let soonest: number | null = null;
        for (const unit of state.units.values()) {
          if (unit[0] === "destroyed" && unit[3] !== null && unit[3] > 0) soonest = soonest === null ? unit[3] : Math.min(soonest, unit[3]);
        }

        if (detail) {
          // the depot's buildings: fuel tanks, ammo store, tank garage
          const hoverBld = hoveredBuilding.value;
          (site.bld ?? []).forEach((b, index) => {
            if (!((b.e >> bit) & 1)) return;
            const [bx, by] = spotOf(`b:${si}:${index}`, b.p);
            leader(sx(b.p[0]), sy(b.p[1]), bx, by);
            const down = state.buildings.get(index)?.[0] === "destroyed" || (state.destroyed && !state.buildings.has(index));
            if (hoverBld?.site === si && hoverBld.index === index) {
              ctx.beginPath();
              ctx.arc(bx, by, 18, 0, Math.PI * 2);
              ctx.strokeStyle = rgba(COLOR.ink, 0.75);
              ctx.lineWidth = 1.5;
              ctx.stroke();
            }
            if (!symbol(buildingIcon(b.u), bx, by, buildingSize, isEnemy, down)) {
              ctx.fillStyle = down ? rgba(COLOR.panel, 0.8) : sideColor(isEnemy);
              ctx.fillRect(bx - 7, by - 7, 14, 14);
            }
            if (down) cross(bx, by, buildingSize * 0.3);
          });
          // every vehicle of the site at its mission position
          site.units.forEach((u, slot) => {
            // a ship is a site of one unit: its site symbol is drawn below, once
            if (!((u.e >> bit) & 1) || site.cat === "ship") return;
            const [ux, uy] = spotOf(`u:${si}:${slot}`, u.p);
            leader(sx(u.p[0]), sy(u.p[1]), ux, uy);
            const unit = state.units.get(slot);
            const dead = unit?.[0] === "destroyed";
            const isHover = hoverUnit?.site === si && hoverUnit.slot === slot;
            const isPicked = selected.value === si && !hasOwnSymbol(site, state.total);
            if (isHover || isPicked) {
              ctx.beginPath();
              ctx.arc(ux, uy, 15, 0, Math.PI * 2);
              ctx.strokeStyle = isPicked ? COLOR.amber : rgba(COLOR.ink, 0.75);
              ctx.lineWidth = isPicked ? 2.25 : 1.5;
              ctx.stroke();
            }
            const type = c.units[u.u]?.it ?? "tank";
            if (!symbol(type, ux, uy, unitSize, isEnemy, dead)) {
              ctx.beginPath();
              ctx.arc(ux, uy, 3.5, 0, Math.PI * 2);
              ctx.fillStyle = dead ? rgba(COLOR.panel, 0.8) : sideColor(isEnemy);
              ctx.fill();
              ctx.strokeStyle = dead ? rgba(COLOR.dim, 0.9) : unit?.[2] ? COLOR.ink : rgba(COLOR.panel, 0.9);
              ctx.lineWidth = 1.25;
              ctx.stroke();
            }
            if (dead) {
              cross(ux, uy, unitSize * 0.28);
            } else if (unit?.[2] && style !== "simple") {
              // on the game's map right now: a small dot under the symbol
              ctx.beginPath();
              ctx.arc(ux, uy + unitSize * 0.6, 2, 0, Math.PI * 2);
              ctx.fillStyle = COLOR.ink;
              ctx.fill();
            }
            if (!dead && inFocus(si) && suspects.get(si)?.has(slot)) maybeMark(ux + 10, uy - 10);
          });
        }
        if (!detail || hasOwnSymbol(site, state.total)) {
          const [px, cy] = detail && site.cat !== "ship" ? spotOf(`s:${si}`, state.p) : [sx(state.p[0]), sy(state.p[1])];
          const marks = {
            enemy: isEnemy, cat: site.cat, size,
            strength: snap ? state.alive / Math.max(1, state.total) : null,
            total: state.total, destroyed: out,
            selected: selected.value === si, hovered: hovered.value === si || (site.cat === "ship" && hoverUnit?.site === si), seen: state.visible > 0,
          };
          if (state.ship && !state.ship.destroyed && state.ship.state !== "observed") {
            // a ship's estimated position: a dashed circle around the symbol
            ctx.beginPath();
            ctx.arc(px, cy, 19, 0, Math.PI * 2);
            ctx.strokeStyle = rgba(sideColor(isEnemy), 0.75);
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          if (!out && inFocus(si) && suspects.has(si)) maybeMark(px + 14, cy - 14);
          if (state.captured && inFocus(si)) {
            // taken from its original owner during the battle
            label(ctx, isEnemy ? "taken by enemy" : "taken by you", px, cy - 30, isEnemy ? COLOR.hostile : COLOR.friendly, 10.5);
          }
          if (site.cat === "airfield" && style !== "simple" && site.rw?.length) {
            const longest = site.rw.reduce((a, b) => (Math.hypot(b[2] - b[0], b[3] - b[1]) > Math.hypot(a[2] - a[0], a[3] - a[1]) ? b : a));
            drawRunwayMark(ctx, px, cy, Math.atan2(-(longest[3] - longest[1]), longest[2] - longest[0]), isEnemy, out);
            drawSiteMarks(ctx, px, cy, 13, marks);
          } else if (style !== "simple" && site.cat === "ship" && symbol(c.units[site.units.find((u) => (u.e >> bit) & 1)?.u ?? ""]?.it ?? "destroyer", px, cy, 26, isEnemy, out)) {
            drawSiteMarks(ctx, px, cy, 12, marks);
          } else if (style !== "simple" && SITE_ICON[site.cat] && symbol(SITE_ICON[site.cat], px, cy, detail ? siteSize : minor ? 20 : 28, isEnemy, out)) {
            drawSiteMarks(ctx, px, cy, minor ? 9 : 13, marks);
          } else {
            drawSite(ctx, px, cy, marks);
          }
          const group = merged.get(si);
          if (group && group.length > 1) {
            // more sites under this symbol: zoom in (or click) to split them
            const text = `+${group.length - 1}`;
            ctx.font = `700 10px ${FONT}`;
            const w = ctx.measureText(text).width + 8;
            ctx.beginPath();
            ctx.roundRect(px + 6, cy + 5, w, 14, 7);
            ctx.fillStyle = clusterHover?.includes(si) ? COLOR.ink : rgba(COLOR.panel, 0.92);
            ctx.fill();
            ctx.strokeStyle = rgba(COLOR.ink, 0.6);
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = clusterHover?.includes(si) ? COLOR.panel : COLOR.ink;
            ctx.textAlign = "left";
            ctx.textBaseline = "middle";
            ctx.fillText(text, px + 10, cy + 12.5);
          }
        }
        const below = py + (style !== "simple" ? 16 : size + 4);
        const named = (layers.labels || si === selected.value) && labelZoom && !minor && !detail;
        if (named) {
          const status = state.destroyed ? (site.cat === "ship" ? " · sunk" : " · destroyed") : state.disarmed ? " · weapons destroyed" : "";
          label(ctx, `${siteName(site)}${status}`, px, below, out ? rgba(COLOR.hostile, 0.95) : rgba(COLOR.ink, 0.85), 11);
        }
        if (state.repairIn !== null && state.repairIn > 0) soonest = state.repairIn;
        if (soonest !== null && inFocus(si)) {
          // a destroyed unit here comes back on a timer
          label(ctx, `${state.repairIn ? "repaired" : "back"} in ${Math.floor(soonest / 60)}:${String(Math.round(soonest % 60)).padStart(2, "0")}`, px, below + (named ? 14 : 0), COLOR.amber, 10.5);
        }
      }

      // --- live contacts
      if (snap) {
        let aimNumber = 0;
        for (const contact of snap.contacts) {
          const px = sx(contact.p[0]), py = sy(contact.p[1]);
          if (contact.kind === "aim" || contact.kind === "poi") {
            // The player's own marks. Aiming points look like the point of interest,
            // in the game's yellow and numbered in the order the game lists them.
            const aim = contact.kind === "aim", tint = aim ? COLOR.aim : COLOR.poi;
            if (aim) aimNumber += 1;
            if (!aim && snap.player) {
              ctx.beginPath();
              ctx.moveTo(sx(snap.player.p[0]), sy(snap.player.p[1]));
              ctx.lineTo(px, py);
              ctx.strokeStyle = rgba(tint, 0.55);
              ctx.lineWidth = 1.25;
              ctx.setLineDash([3, 5]);
              ctx.stroke();
              ctx.setLineDash([]);
            }
            if (!onScreen(px, py)) continue;
            const rings: [number, number, number][] = [[19, 5, 0.28], [19, 2.25, 1]];
            if (!aim) rings.push([8, 2, 1]);
            for (const [radius, width, alpha] of rings) {
              ctx.beginPath();
              ctx.arc(px, py, radius, 0, Math.PI * 2);
              ctx.strokeStyle = rgba(tint, alpha);
              ctx.lineWidth = width;
              ctx.stroke();
            }
            ctx.beginPath();
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              ctx.moveTo(px + dx * (aim ? 15 : 12), py + dy * (aim ? 15 : 12));
              ctx.lineTo(px + dx * 27, py + dy * 27);
            }
            ctx.strokeStyle = tint;
            ctx.lineWidth = 2.25;
            ctx.stroke();
            if (aim) {
              // the number rides on the ring, so the target under it stays visible
              ctx.beginPath();
              ctx.arc(px + 15, py - 15, 8.5, 0, Math.PI * 2);
              ctx.fillStyle = tint;
              ctx.fill();
              ctx.strokeStyle = rgba(COLOR.panel, 0.9);
              ctx.lineWidth = 1.5;
              ctx.stroke();
              ctx.font = `700 11px ${FONT}`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillStyle = "#1c1c1e";
              ctx.fillText(String(aimNumber), px + 15, py - 14.5);
            }
            if (snap.player) label(ctx, `${(Math.hypot(contact.p[0] - snap.player.p[0], contact.p[1] - snap.player.p[1]) / 1000).toFixed(1)} km`, px, py + 31, tint, 12);
            continue;
          }
          if (contact.kind === "air" && !layers.aircraft) continue;
          if (contact.kind === "ground" && !showConvoys) continue;
          if (contact.aff !== "enemy" && enemyOnly) continue;
          if (!onScreen(px, py)) continue;
          const color = contact.aff === "enemy" ? COLOR.hostile : contact.aff === "ally" ? COLOR.friendly : COLOR.unknown;
          if (contact.kind === "air") {
            const angle = Math.atan2(contact.dir[0], contact.dir[1]);
            ctx.save();
            ctx.translate(px, py);
            ctx.rotate(angle);
            ctx.beginPath();
            ctx.moveTo(0, -6);
            ctx.lineTo(4.5, 5);
            ctx.lineTo(0, 2.5);
            ctx.lineTo(-4.5, 5);
            ctx.closePath();
            ctx.fillStyle = color;
            ctx.fill();
            ctx.restore();
          } else if (contact.kind === "ground") {
            ctx.fillStyle = color;
            ctx.fillRect(px - 2.5, py - 2.5, 5, 5);
          } else {
            ctx.beginPath();
            ctx.arc(px, py, 5, 0, Math.PI * 2);
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
        }
        for (const convoy of showConvoys ? snap.convoys : []) {
          if (!convoy.enemy && enemyOnly) continue;
          const px = sx(convoy.p[0]), py = sy(convoy.p[1]);
          if (!onScreen(px, py)) continue;
          const color = sideColor(convoy.enemy);
          const angle = Math.atan2(convoy.dir[0], convoy.dir[1]);
          const isHover = convoy.id === hoveredConvoy.value;
          if (isHover) {
            ctx.beginPath();
            ctx.arc(px, py, 15, 0, Math.PI * 2);
            ctx.strokeStyle = rgba(COLOR.ink, 0.75);
            ctx.lineWidth = 1.5;
            ctx.stroke();
          }
          drawChevron(ctx, px, py, angle, 9, color, convoy.state === "observed" ? "solid" : convoy.state === "predicted" ? "hollow" : "ghost");
          if (isHover) {
            const what = `${convoy.n} ${convoy.kind === "armor" ? "armoured vehicles" : convoy.kind === "supply" ? "supply trucks" : "vehicles"}`;
            const how = convoy.state === "observed" ? "" : convoy.state === "predicted" ? ` · estimated, unseen ${Math.round((convoy.unseen_s ?? 0) / 60)} min` : " · expected";
            label(ctx, `${convoy.enemy ? "Enemy" : "Friendly"} column · ${what}${how}`, px + 20, py - 14, convoy.state === "observed" ? COLOR.ink : COLOR.amber, 11, "left");
            const dest = convoy.to !== null ? v.sites[convoy.to] : null;
            if (dest) {
              const eta = convoy.eta_s !== null ? ` in ${Math.floor(convoy.eta_s / 60)}:${String(Math.round(convoy.eta_s % 60)).padStart(2, "0")}` : "";
              label(ctx, `to ${siteName(dest)}${eta}`, px + 20, py + 1, rgba(COLOR.ink, 0.8), 10.5, "left");
            }
          }
        }
        if (snap.player) {
          const p = snap.player, px = sx(p.p[0]), py = sy(p.p[1]);
          const angle = Math.atan2(p.dir[0], p.dir[1]);
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + Math.sin(angle) * 10000 * cam.ppm, py - Math.cos(angle) * 10000 * cam.ppm);
          ctx.strokeStyle = rgba(COLOR.ink, 0.5);
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(angle);
          ctx.beginPath();
          ctx.moveTo(0, -9);
          ctx.lineTo(7, 7);
          ctx.lineTo(0, 3);
          ctx.lineTo(-7, 7);
          ctx.closePath();
          ctx.fillStyle = COLOR.ink;
          ctx.fill();
          ctx.strokeStyle = COLOR.panel;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.restore();
          label(ctx, "You", px + 12, py - 6, COLOR.ink, 11.5, "left");
        }
      }

      return animating;
    };

    const paint = (time: number) => {
      frame = 0;
      if (baseDirty) {
        baseDirty = false;
        paintBase();
      }
      if (liveDirty) {
        liveDirty = false;
        if (paintLive(time)) {
          // alerts breathe at a modest frame rate
          setTimeout(() => invalidate(), 50);
        }
      }
    };

    // -------------------------------------------------------- interaction
    /** A single vehicle under the pointer; only at close zoom. */
    const unitAt = (px: number, py: number): { site: number; slot: number } | null => {
      const v = variant.value;
      if (!v || cam.ppm <= DETAIL_PPM) return null;
      const bit = eraIndex.value;
      let best: { site: number; slot: number } | null = null, bestD = 16;
      const states = siteStates.value;
      v.sites.forEach((site, si) => {
        if (site.cat === "radar_pad" || !siteShown(site, si)) return;
        site.units.forEach((u, slot) => {
          if (!((u.e >> bit) & 1)) return;
          const state = states.get(si);
          const ship = site.cat === "ship";
          const [x, y] = ship && state ? [sx(state.p[0]), sy(state.p[1])] : spotOf(`u:${si}:${slot}`, u.p);
          const d = Math.hypot(x - px, y - py);
          if (d < bestD && (ship || d < 13)) {
            bestD = d;
            best = { site: si, slot };
          }
        });
      });
      return best;
    };
    /** A depot building under the pointer; only at close zoom. */
    const buildingAt = (px: number, py: number): { site: number; index: number } | null => {
      const v = variant.value;
      if (!v || cam.ppm <= DETAIL_PPM) return null;
      const bit = eraIndex.value;
      let best: { site: number; index: number } | null = null, bestD = 16;
      v.sites.forEach((site: Site, si) => {
        if (!siteShown(site, si)) return;
        (site.bld ?? []).forEach((b, index) => {
          if (!((b.e >> bit) & 1)) return;
          const [x, y] = spotOf(`b:${si}:${index}`, b.p);
          const d = Math.hypot(x - px, y - py);
          if (d < bestD) {
            bestD = d;
            best = { site: si, index };
          }
        });
      });
      return best;
    };
    const convoyAt = (px: number, py: number): number | null => {
      const snap = isLive.value ? snapshot.value : null;
      if (!snap || !convoysShown.value) return null;
      let best: number | null = null, bestD = 14;
      for (const convoy of snap.convoys) {
        if (!convoy.enemy && prefs.value.enemyOnly) continue;
        const d = Math.hypot(sx(convoy.p[0]) - px, sy(convoy.p[1]) - py);
        if (d < bestD) {
          bestD = d;
          best = convoy.id;
        }
      }
      return best;
    };
    const siteAt = (px: number, py: number): number | null => {
      const v = variant.value;
      if (!v) return null;
      if (cam.ppm <= DETAIL_PPM) {
        // zoomed out: only the symbols actually drawn (one per merged group)
        let best: number | null = null, bestD = 18;
        for (const cl of clusters) {
          const d = Math.hypot(cl.x - px, cl.y - py);
          if (d < bestD) {
            bestD = d;
            best = cl.si;
          }
        }
        return best;
      }
      const states = siteStates.value;
      let best: number | null = null, bestD = 18;
      v.sites.forEach((site: Site, si) => {
        if (site.cat === "radar_pad" || !siteShown(site)) return;
        if ((states.get(si)?.total ?? 0) === 0 && site.cat !== "airfield") return;
        if (!hasOwnSymbol(site, states.get(si)?.total ?? 0)) return;
        const state = states.get(si);
        const [x, y] = site.cat === "ship" && state ? [sx(state.p[0]), sy(state.p[1])] : spotOf(`s:${si}`, site.p);
        const d = Math.hypot(x - px, y - py);
        if (d < bestD) {
          bestD = d;
          best = si;
        }
      });
      return best;
    };

    const clearHover = () => {
      if (hovered.value !== null) hovered.value = null;
      if (hoveredUnit.value) hoveredUnit.value = null;
      if (hoveredBuilding.value) hoveredBuilding.value = null;
      if (hoveredCluster.value) hoveredCluster.value = null;
      if (hoveredConvoy.value !== null) hoveredConvoy.value = null;
      hoverAt.value = null;
    };
    let drag: { x: number; y: number; moved: boolean } | null = null;
    const point = (e: PointerEvent | WheelEvent): [number, number] => {
      const rect = host.getBoundingClientRect();
      return [e.clientX - rect.left, e.clientY - rect.top];
    };
    const down = (e: PointerEvent) => {
      const [px, py] = point(e);
      if (e.button !== 0) return;
      host.setPointerCapture(e.pointerId);
      drag = { x: px, y: py, moved: false };
    };
    const move = (e: PointerEvent) => {
      const [px, py] = point(e);
      onCursor?.(toWorld(px, py));
      if (drag) {
        const dx = px - drag.x, dy = py - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
        if (drag.moved) clearHover();
        if (drag.moved && prefs.value.follow) setPref({ follow: false }); // moving the map yourself ends "follow me"
        cam.x -= dx / cam.ppm;
        cam.z += dy / cam.ppm;
        drag.x = px;
        drag.y = py;
        clamp();
        invalidate(true);
        saveSoon();
        return;
      }
      // nearest kind of thing first: a building, a vehicle, a site, then a column
      const building = buildingAt(px, py);
      const unit = building ? null : unitAt(px, py);
      const site = building || unit ? null : siteAt(px, py);
      const group = site !== null ? clusters.find((cl) => cl.si === site && cl.members.length > 1)?.members ?? null : null;
      const convoy = building || unit || site !== null ? null : convoyAt(px, py);
      if (convoy !== hoveredConvoy.value) hoveredConvoy.value = convoy;
      if (building?.site !== hoveredBuilding.value?.site || building?.index !== hoveredBuilding.value?.index) hoveredBuilding.value = building;
      if (unit?.site !== hoveredUnit.value?.site || unit?.slot !== hoveredUnit.value?.slot) hoveredUnit.value = unit;
      if (String(group) !== String(hoveredCluster.value)) hoveredCluster.value = group;
      const single = group ? null : site;
      if (single !== hovered.value) hovered.value = single;
      const any = building || unit || site !== null || convoy !== null;
      hoverAt.value = any ? { x: e.clientX, y: e.clientY } : null;
      host.style.cursor = any ? "pointer" : "grab";
    };
    const up = (e: PointerEvent) => {
      const [px, py] = point(e);
      if (drag && !drag.moved) {
        const building = buildingAt(px, py);
        const unit = building ? null : unitAt(px, py);
        const site = building?.site ?? unit?.site ?? siteAt(px, py);
        const group = cam.ppm <= DETAIL_PPM ? clusters.find((cl) => cl.si === site && cl.members.length > 1) : undefined;
        if (group) {
          // a merged symbol: zoom in until its sites come apart
          const states = siteStates.value;
          const pts = group.members.map((si) => states.get(si)?.p ?? variant.value!.sites[si].p);
          const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
          focusOn([cx, cz], Math.min(DETAIL_PPM * 1.05, cam.ppm * 3));
        } else {
          selected.value = site;
        }
      }
      drag = null;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const [px, py] = point(e);
      const before = toWorld(px, py);
      cam.ppm *= Math.exp(-e.deltaY * 0.0015);
      clamp();
      const after = toWorld(px, py);
      cam.x += before[0] - after[0];
      cam.z += before[1] - after[1];
      clamp();
      invalidate(true);
      saveSoon();
    };
    const leave = () => {
      onCursor?.(null);
      clearHover();
    };
    const noMenu = (e: Event) => e.preventDefault();

    host.addEventListener("pointerdown", down);
    host.addEventListener("pointermove", move);
    host.addEventListener("pointerup", up);
    host.addEventListener("pointerleave", leave);
    host.addEventListener("wheel", wheel, { passive: false });
    host.addEventListener("contextmenu", noMenu);
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    loadIcons();

    const stops = [
      effect(() => {
        const l = level.value;
        variant.value;
        if (l && fitted !== `${l.id}:${view.value.variant}`) {
          fitted = `${l.id}:${view.value.variant}`;
          if (!restoreCamera(l)) fit(l);
          clamp();
        }
        if (l?.lines && lines?.id !== l.id && loadingLines !== l.id) {
          loadingLines = l.id;
          packJson<RoadLines>(`levels/${l.lines}`)
            .then((data) => {
              const boxed = (pts: number[]): Line => {
                const box: Line["box"] = [Infinity, Infinity, -Infinity, -Infinity];
                for (let i = 0; i + 1 < pts.length; i += 2) {
                  box[0] = Math.min(box[0], pts[i]);
                  box[1] = Math.min(box[1], pts[i + 1]);
                  box[2] = Math.max(box[2], pts[i]);
                  box[3] = Math.max(box[3], pts[i + 1]);
                }
                return { pts, box };
              };
              if (level.value?.id !== l.id) return;
              lines = { id: l.id, shown: data.shown.map((kind) => ({ c: kind.c, w: kind.w, lines: kind.l.map(boxed) })), extra: data.extra.map(boxed) };
              invalidate(true);
            })
            .catch(() => (loadingLines = ""));
        }
        const light = prefs.value.mapLight;
        if (l && (art?.id !== l.id || art.src !== (l.image_url ?? l.image ?? "") || art.light !== light) && loadingArt !== `${l.id}:${l.image_url ?? l.image}:${light}`) {
          {
            loadingArt = `${l.id}:${l.image_url ?? l.image}:${light}`;
            if (art?.id !== l.id) art = null;
            loadArtwork(l, light).then((a) => {
              if (level.value?.id === l.id) {
                art = a;
                invalidate(true);
              }
            }).catch(() => {});
          }
        }
        invalidate(true);
      }),
      effect(() => {
        snapshot.value; siteStates.value; selected.value; hovered.value; eraIndex.value; enemyTeam.value;
        invalidate();
      }),
      effect(() => {
        prefs.value.layers; prefs.value.show; prefs.value.enemyOnly;
        invalidate(true);
      }),
      effect(() => {
        coverVersion.value; iconVersion.value; hoveredUnit.value; hoveredBuilding.value; hoveredCluster.value; hoveredConvoy.value; prefs.value.iconStyle;
        invalidate();
      }),
      effect(() => {
        // "Follow me": keep the player in the middle of the map.
        const s = snapshot.value;
        if (!prefs.value.follow || !isLive.value || !s?.player) return;
        cam.x = s.player.p[0];
        cam.z = s.player.p[1];
        clamp();
        invalidate(true);
      }),
      effect(() => {
        // Recompute terrain cover when the sites, their state or the altitude change.
        const l = level.value, v = variant.value, c = core.value, p = prefs.value;
        if (!p.layers.cover) {
          clearCover();
          return;
        }
        if (!l || !v || !c || !l.terrain) return;
        if (terrainReady.value !== l.id) {
          loadTerrain(l).catch(() => {});
          return;
        }
        const bit = eraIndex.value, enemy = enemyTeam.value, states = siteStates.value;
        const sites: { x: number; z: number; reach: number }[] = [];
        v.sites.forEach((site, si) => {
          const state = states.get(si);
          if ((state?.owner ?? site.team) !== enemy || (site.moves && site.cat !== "ship") || state?.ship?.destroyed) return;
          let reach = 0;
          site.units.forEach((u, slot) => {
            if (((u.e >> bit) & 1) && state?.units.get(slot)?.[0] !== "destroyed") reach = Math.max(reach, reachOf(u.u), u.tr ?? 0);
          });
          const here = state?.p ?? site.p;
          if (reach > 0) sites.push({ x: here[0], z: here[1], reach });
        });
        const liveAlt = isLive.value ? snapshot.value?.player?.alt_m : null;
        const follow = p.coverLive && liveAlt != null;
        requestCover(l, sites, follow ? liveAlt! : p.coverAlt, follow ? false : p.coverAgl);
      }),
      effect(() => {
        const request = focusRequest.value;
        if (!request) return;
        cam.x = request.p[0];
        cam.z = request.p[1];
        if (request.zoom) cam.ppm = Math.max(cam.ppm, request.zoom);
        clamp();
        invalidate(true);
      }),
    ];
    return () => {
      stops.forEach((stop) => stop());
      observer.disconnect();
      host.removeEventListener("pointerdown", down);
      host.removeEventListener("pointermove", move);
      host.removeEventListener("pointerup", up);
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("wheel", wheel);
      host.removeEventListener("contextmenu", noMenu);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const gamma = gammaOf(prefs.value.mapLight).toFixed(3);
  return (
    <div class="map" ref={wrap}>
      <svg width="0" height="0" style="position:absolute" aria-hidden="true">
        <filter id="ntl-map-tone" color-interpolation-filters="sRGB">
          <feComponentTransfer>
            <feFuncR type="gamma" amplitude="1" exponent={gamma} offset="0" />
            <feFuncG type="gamma" amplitude="1" exponent={gamma} offset="0" />
            <feFuncB type="gamma" amplitude="1" exponent={gamma} offset="0" />
          </feComponentTransfer>
        </filter>
      </svg>
      <canvas ref={baseRef} />
      <canvas ref={liveRef} />
    </div>
  );
}
