// The Phi app answers a plugin's `phi:host:footer` query with plugins/footer/host.ts, and `pix:services:query` with the store its
// page reads. Tests of the footer inside such a host make their fake Pi answer the same way. Without a second argument the
// store is `shown` here: what pix handed over. A test that checks phi's page too passes phi's own setScreenPart.
// Not a test file (the runner only takes *.test.mjs).
import { createJiti } from "jiti";
const jiti = createJiti(import.meta.url);
const { host } = await jiti.import("../../plugins/footer/host.ts");
/** The parts pix handed to its host, by key; a part set to undefined is gone. */
export const shown = {};
const keep = (key, value) => { if (value === undefined) delete shown[key]; else shown[key] = value; };
export function withPhiHost(pi, setScreenPart = keep) {
	const emit = pi.events.emit.bind(pi.events);
	pi.events.emit = (name, data) => {
		if (name === "phi:host:footer") return Object.assign(data, host(pi));
		if (name === "pix:services:query") Object.assign(data, { setScreenPart });
		return emit(name, data);
	};
	return pi;
}
