// Prints a release's notes from the changelog the app itself shows.
import { readFileSync } from "node:fs";

const wanted = (process.argv[2] ?? "").replace(/^v/, "");
const log = JSON.parse(readFileSync(new URL("../ui/src/changelog.json", import.meta.url), "utf8"));
const entry = log.find((e) => e.version === wanted) ?? log[0];
const lines = [];
for (const section of entry.sections) {
  lines.push(`### ${section.title}`, "", ...section.items.map((item) => `- ${item}`), "");
}
lines.push("---", "", "**Already have the app?** Press the blue *Update* button at the top: it restarts with the new version by itself.", "", "**New here?** Download `Nuclear-Thunder-Live-Setup.exe` below, or the portable ZIP.");
console.log(lines.join("\n"));
