// What changed in each version, grouped the way War Thunder's own changelogs
// are. Opens by itself once after an update and from Settings any time.

import { signal } from "@preact/signals";
import log from "../changelog.json";
import { Icon } from "./shared";

declare const __APP_VERSION__: string;
export const APP_VERSION = __APP_VERSION__;

interface Entry { version: string; date: string; title?: string; sections: { title: string; items: string[] }[] }
const entries = log as Entry[];
export const changelogOpen = signal(false);

/** Shows the changelog when this version runs for the first time after an update. */
export function announceUpdate() {
  try {
    const before = localStorage.getItem("ntl.version");
    if (before === APP_VERSION) return;
    localStorage.setItem("ntl.version", APP_VERSION);
    // Not on a first installation: there is nothing "new" to tell yet.
    if (before || localStorage.getItem("ntl.used")) changelogOpen.value = true;
    localStorage.setItem("ntl.used", "1");
  } catch {
    /* storage unavailable */
  }
}

const longDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

export function Changelog() {
  if (!changelogOpen.value) return null;
  const close = () => (changelogOpen.value = false);
  return (
    <div class="scrim" onClick={(e) => e.target === e.currentTarget && close()}>
      <div class="dialog changelog material" role="dialog" aria-label="Changelog">
        <header>
          <h2>Changelog</h2>
          <button class="tool plain" onClick={close} aria-label="Close">{Icon.close}</button>
        </header>
        <div class="dialog-body">
          {entries.map((entry, index) => (
            <details key={entry.version} open={index === 0}>
              <summary>
                <b>Update {entry.version}</b>
                {entry.title && <span>{entry.title}</span>}
                <time>{longDate(entry.date)}</time>
              </summary>
              {entry.sections.map((section) => (
                <section key={section.title}>
                  <h4>{section.title}</h4>
                  <ul>{section.items.map((item) => <li key={item}>{item}</li>)}</ul>
                </section>
              ))}
            </details>
          ))}
        </div>
      </div>
    </div>
  );
}
