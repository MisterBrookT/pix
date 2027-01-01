// A session's event bus on which a host answers `pix:services:query` with `services` (docs/interface.md); nothing by default, so the
// plugins use their own ways, as in plain Pi. Not a test file.
/** Makes the host answer on pi's own bus. */
export function answerAsHost(pi, services = {}) {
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
