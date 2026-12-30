// Which rows of phi.db are pix's. They are copied to pix.db and written to both; every other row is phi's and stays there.
// tests/shared/own-data.test.mjs fails when the code uses a key that is in no list here.
const KEYS = new Set(["account-check", "account-poll", "accounts-health", "accounts-usage", "agy-login", "agy-usage", "alert-sender", "alert-sent", "alert-sent-at",
	"alert-sent-run", "alert-started", "brook-last-message", "build-refusal-seen", "build-scan", "build-scan-at", "cache-daily", "claude-renew", "codex-renew", "desk",
	"fast", "fast-fallbacks", "network-failures-open", "route", "session-accounts", "session-parents", "session-parent-times", "strip"]);
const KEY_STARTS = ["health-", "kept:", "nightly:", "pr-owner:", "talk:"];
// Not here: the claims `alert-claim:`, which must be new in both files (phidb.ts claimOnce).
/** pix's, but phi writes them too, in phi.db alone: once pix reads pix.db, the newer row of the two counts. `kept:` is here because a session
 * on a version from before step 13 writes it there alone; a message that is in the session already is never sent again (kept.ts). */
export const phiWritesToo = (key: string): boolean => key === "brook-last-message" || key.startsWith("kept:") || key.startsWith("pr-owner:") || key.startsWith("talk:");
/** phi writes these; pix reads them in phi.db. */
export const PHI_KEYS = ["nightly", "release-candidate", "release-watch", "release-fetch-fails", "release-refusal", "release-rolled-back", "release-upgrade-broken", "release-checked", "relay-deploy-failed"];
const KINDS = new Set(["agy-request", "cache-event", "health", "network-failure", "proc-usage", "route-event", "thinking-retry"]);
/** Of these a row goes to both files, as state does: an older version, running or brought back, decides by them. route-event: which account
 * is used up. proc-usage: which session needs a memory alert. health-view/: whether to work the views out again. */
const KINDS_IN_BOTH = new Set(["proc-usage", "route-event"]);

export const ownsKey = (key: string): boolean => KEYS.has(key) || KEY_STARTS.some(s => key.startsWith(s));
export const ownsKind = (kind: string): boolean => KINDS.has(kind) || kind.startsWith("health-view/");
export const inBoth = (kind: string): boolean => KINDS_IN_BOTH.has(kind) || kind.startsWith("health-view/");
