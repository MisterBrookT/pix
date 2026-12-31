// A session's event bus on which a host answers, without phi: `phi:host:<plugin>` with that plugin's own host.ts, which is what
// phi does with it. `services` is what the host offers under `pix:services:query` (docs/interface.md); nothing by default, so
// the plugins use their own ways, as in plain Pi. Not a test file.
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url), plugins = fileURLToPath(new URL("../../plugins/", import.meta.url));
const hosts = new Map();
for (const d of readdirSync(plugins, { withFileTypes: true })) if (d.isDirectory() && existsSync(`${plugins}${d.name}/host.ts`)) hosts.set(d.name, (await jiti.import(`${plugins}${d.name}/host.ts`)).host);

/** Makes the host answer on pi's own bus. */
export function answerAsHost(pi, services = {}) {
	for (const [name, host] of hosts) {
		let parts;
		pi.events.on(`phi:host:${name}`, bag => { Object.assign(bag, parts ??= host(pi)); });
	}
	pi.events.on("pix:services:query", bag => { Object.assign(bag, services); });
	return pi;
}
/** A small synchronous bus with the host on it. */
export function hostEvents(services) {
	const listeners = new Map();
	const events = {
		on(name, handler) {
			if (!listeners.has(name)) listeners.set(name, new Set());
			listeners.get(name).add(handler);
			return () => listeners.get(name).delete(handler);
		},
		emit(name, data) { for (const handler of listeners.get(name) ?? []) handler(data); },
	};
	return answerAsHost({ events, on() {} }, services).events;
}
