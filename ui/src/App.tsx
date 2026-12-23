import { signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { MapView } from "./map/MapView";
import { level, loadError, notice, noticeRestart, prefs, snapshot } from "./store";
import { shell } from "./transport";
import { Bar, openPopover, ThreatChip } from "./ui/Bar";
import { startUpdateChecks } from "./ui/updates";
import { FILTERS, pickFilter, selected, setPref } from "./store";
import { SettingsDialog } from "./ui/Settings";
import { announceUpdate, Changelog } from "./ui/Changelog";
import { HoverCard, Sidebar } from "./ui/Sidebar";

const cursor = signal<[number, number] | null>(null);

function gridRef(world: [number, number]): string {
  const l = level.value;
  if (!l?.grid_step) return "";
  const column = Math.floor((world[0] - l.bounds[0]) / l.grid_step[0]);
  const row = Math.floor((l.bounds[3] - world[1]) / l.grid_step[1]);
  if (row < 0 || row > 25 || column < 0) return "";
  return `${String.fromCharCode(65 + row)}${column + 1}`;
}

/** A short, quiet tone when a column reaches an enemy site. */
function useAlertTone() {
  useEffect(() => {
    const known = new Set<string>();
    let audio: AudioContext | null = null;
    return snapshot.subscribe((s) => {
      if (!s) return;
      const now = s.alerts.filter((a) => a.phase === "now" && a.kind === "stack").map((a) => a.id);
      const fresh = now.some((id) => !known.has(id));
      known.clear();
      now.forEach((id) => known.add(id));
      if (!fresh || !prefs.value.sound) return;
      try {
        audio ??= new AudioContext();
        const osc = audio.createOscillator(), gain = audio.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(660, audio.currentTime);
        osc.frequency.exponentialRampToValueAtTime(880, audio.currentTime + 0.18);
        gain.gain.setValueAtTime(0.0001, audio.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.06, audio.currentTime + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.5);
        osc.connect(gain).connect(audio.destination);
        osc.start();
        osc.stop(audio.currentTime + 0.55);
      } catch {
        /* no audio device: the glow on the map is enough */
      }
    });
  }, []);
}

/** Keys: F follow me, Esc close, 1-9 filters, 0 all, E enemy only, P side panel. */
function useShortcuts() {
  useEffect(() => {
    startUpdateChecks();
    announceUpdate();
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select") || event.altKey || event.ctrlKey || event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key === "escape") {
        if (openPopover.value) openPopover.value = null;
        else selected.value = null;
      } else if (key === "f") setPref({ follow: !prefs.value.follow });
      else if (key === "e") setPref({ enemyOnly: !prefs.value.enemyOnly });
      else if (key === "p") setPref({ rail: !prefs.value.rail });
      else if (key === "0") pickFilter(null, false);
      else if (/^[1-9]$/.test(key) && FILTERS[Number(key) - 1]) pickFilter(FILTERS[Number(key) - 1].id, event.shiftKey);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export function App() {
  useAlertTone();
  useShortcuts();
  const position = cursor.value;
  const player = snapshot.value?.player;
  return (
    <div class="app" onPointerDownCapture={(e) => !(e.target as HTMLElement).closest(".anchor") && openPopover.value && (openPopover.value = null)}>
      <MapView onCursor={(world) => (cursor.value = world)} />
      <Bar />
      <ThreatChip />
      <Sidebar />
      <HoverCard />
      <div class="readout material">
        {position && (gridRef(position) || player) ? (
          <>
            {gridRef(position) && <b>{gridRef(position)}</b>}
            {player && <span>{(Math.hypot(position[0] - player.p[0], position[1] - player.p[1]) / 1000).toFixed(1)} km from you</span>}
          </>
        ) : (
          <span>Drag to move · scroll to zoom · point at anything for details</span>
        )}
      </div>
      {loadError.value && <div class="banner error material">{loadError.value}</div>}
      {!loadError.value && notice.value && (
        <div class="banner material">
          <span>{notice.value}</span>
          {noticeRestart.value && <button onClick={() => shell("restart_app")}>Restart now</button>}
          <button class="plain" onClick={() => ((notice.value = null), (noticeRestart.value = false))}>Later</button>
        </div>
      )}
      <SettingsDialog />
      <Changelog />
    </div>
  );
}
