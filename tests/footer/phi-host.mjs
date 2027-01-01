// The Phi app answers `pix:services:query` with the store its page reads. Tests of the footer inside such a host make their fake Pi
// answer the same way. Without a second argument the store is `shown` here: what pix handed over. A test that checks phi's page too
// passes phi's own setScreenPart. Not a test file (the runner only takes *.test.mjs).
/** The parts pix handed to its host, by key; a part set to undefined is gone. */
export const shown = {};
const keep = (key, value) => { if (value === undefined) delete shown[key]; else shown[key] = value; };
export function withPhiHost(pi, setScreenPart = keep) {
	const emit = pi.events.emit.bind(pi.events);
	pi.events.emit = (name, data) => {
		if (name === "pix:services:query") Object.assign(data, { setScreenPart });
		return emit(name, data);
	};
	return pi;
}
