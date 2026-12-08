// Startet Vitest mit einheitlich geschriebenem Laufwerksbuchstaben (KAN-291).
// Unter Windows kann das Arbeitsverzeichnis „c:\…“ statt „C:\…“ heißen (VS Code, Git Bash). Dann lädt
// Vitest sich selbst unter beiden Schreibweisen und meldet „failed to find the runner“ / „no tests“.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

let ordner = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform === "win32" && /^[a-z]:/.test(ordner)) ordner = ordner[0].toUpperCase() + ordner.slice(1);

const vitest = path.join(ordner, "node_modules", "vitest", "vitest.mjs");
const lauf = spawnSync(process.execPath, [vitest, ...process.argv.slice(2)], { cwd: ordner, stdio: "inherit" });
if (lauf.error) console.error("Vitest ließ sich nicht starten:", lauf.error.message);
process.exit(lauf.status ?? 1);
