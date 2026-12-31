// Where the shared Phi data lives: PHI_HOME, else ~/.phi (tests get a temp HOME and PHI_HOME from tests/helpers/hermetic.mjs).
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join, resolve } from "node:path";

// tools 2026-12-26 (as phi #372): `node --test <file>` without the preload read and wrote the real home. A file's own import of the
// preload is too late: its other imports have read the home by then. NODE_TEST_CONTEXT is set by node in every test process.
function notReal(path: string, real: string): string {
	if (process.env.NODE_TEST_CONTEXT && canonical(path) === canonical(join(userInfo().homedir, real))) throw new Error(`a test may not use the real ~/${real}: run it with node --import ./tests/helpers/hermetic.mjs --test <file>`);
	return path;
}

const phiPath = (env: NodeJS.ProcessEnv): string => env.PHI_HOME || join(homedir(), ".phi");
export const phiHome = (env: NodeJS.ProcessEnv = process.env): string => notReal(phiPath(env), ".phi");
/** ~/.phi, ~/.pi/agent and ~/.pix of the user, whatever PHI_HOME, PI_CODING_AGENT_DIR and PIX_HOME say. */
export const userPhi = (home = homedir()): string => notReal(join(home, ".phi"), ".phi");
export const userAgent = (home = homedir()): string => notReal(join(home, ".pi/agent"), ".pi/agent");
export const userPix = (home = homedir()): string => notReal(join(home, ".pix"), ".pix");
/** pix's own folder (versions, jobs): PIX_HOME, else ~/.pix. */
export const pixHome = (env: NodeJS.ProcessEnv = process.env): string => notReal(env.PIX_HOME || join(homedir(), ".pix"), ".pix");
const elsewhere = (): boolean => !!process.env.PHI_HOME && canonical(process.env.PHI_HOME) !== canonical(join(homedir(), ".phi"));
/** Is there a ~/.phi, or a PHI_HOME asked for by name? Without one pix uses only its own folder, and never makes one. */
export const hasPhi = (): boolean => elsewhere() || existsSync(phiHome());
/** Where pix keeps its data: PIX_HOME, else ~/.pix. A PHI_HOME elsewhere (a test, a check run) keeps its copy inside itself: it must never
 * be copied over the data in the real ~/.pix. */
export const ownHome = (): string => !process.env.PIX_HOME && elsewhere() ? notReal(join(process.env.PHI_HOME!, "pix"), ".pix") : pixHome();
/** Where a lock is: login renewal, the health worker. Every one of these must be held, in this order. A version from before the move knows
 * only ~/.phi, a later one will know only ~/.pix; who holds both keeps out both, so sessions need not change over together (PLAN.md step 13). */
export const lockHomes = (): string[] => onlyOwn() ? [ownHome()] : [phiHome(), ownHome()];
const kind = (path: string) => { const s = lstatSync(path, { throwIfNoEntry: false }); return s && (s.isDirectory() ? "folder" : s.isSymbolicLink() ? "link" : "other"); };
/** A whole folder of pix's (proactive, boards, ...): in ~/.phi until scripts/own-data.mjs swaps it, then in ~/.pix with a link at the
 * old path. So it is one folder for every version, and both paths work. */
export function ownFolder(name: string, phi = phiHome()): string {
	const old = join(phi, name), own = join(ownHome(), name);
	return existsSync(phi) && (kind(old) === "folder" || kind(own) !== "folder") ? old : own;
}
/** A file that was copied or linked into ~/.pix (history.db, config/owners.json): that one as soon as it is there. */
export function ownCopy(name: string): string {
	const own = join(ownHome(), name);
	return !hasPhi() || existsSync(own) ? own : join(phiHome(), name);
}
let marker = { file: "", stamp: "", moved: false, only: false };
/** Does pix read its settings in ~/.pix? `"moved": true` in ~/.pix/config.json says so; without a ~/.phi always. */
const settingsMoved = (): boolean => marked("moved");
/** Does pix write nothing of its own in ~/.phi any more? `"only": true` there, set by `own-data.mjs stop-old` (PLAN step 14); without a ~/.phi always. */
export const onlyOwn = (): boolean => marked("only");
function marked(mark: "moved" | "only"): boolean {
	if (!hasPhi()) return true;
	const file = join(ownHome(), "config.json"), st = statSync(file, { throwIfNoEntry: false }), stamp = st ? `${st.mtimeMs} ${st.size} ${st.ino}` : "";
	if (marker.file !== file || marker.stamp !== stamp) {
		// Unreadable: what it was before. The config check names the error.
		try {
			const said = (st ? JSON.parse(readFileSync(file, "utf8")) : {}) as { moved?: unknown; only?: unknown };
			marker = { file, stamp, moved: said.moved === true, only: said.moved === true && said.only === true };
		} catch { return marker.file === file && marker[mark]; }
	}
	return marker[mark];
}
/** The home of the settings pix reads now. */
export const settingsHome = (): string => settingsMoved() ? ownHome() : phiHome();
/** Pi's agent folder: PI_CODING_AGENT_DIR, else ~/.pi/agent. */
export const agentHome = (env: NodeJS.ProcessEnv = process.env, home = homedir()): string => notReal(env.PI_CODING_AGENT_DIR || join(home, ".pi/agent"), ".pi/agent");

function canonical(path: string): string {
	try { return realpathSync(path); } catch { return resolve(path); }
}

/** Pass an env role only for a new claim, never a saved role or an explicit /session command. */
export function homeRefusal(envRole?: string, target?: string): string | undefined {
	const check = process.env.PHI_CHECK === "1";
	const nested = envRole?.trim() === "desk" && process.env.PI_SESSION_ID?.trim();
	if (!check && !nested) return;
	const real = canonical(join(userInfo().homedir, ".phi"));
	if (canonical(phiPath(process.env)) !== real && (!target || canonical(target) !== real)) return;
	return check ? "PHI_CHECK=1 refuses shared state in the real ~/.phi; use tests/helpers/check-home.mjs"
		: "Nested PHI_AGENT=desk refused in the real ~/.phi; use /session desk explicitly";
}
