// The routing rule (routing-rule.ts) as configured.
import { parseRouting, ROUTING_DEFAULTS, type RoutingSpec } from "./routing-rule.ts";
import { readRouting } from "./store.ts";

/** The configured `routing`, or the defaults when the key is absent. A bad file throws. */
export const routingSpec = (): RoutingSpec => {
	const raw = readRouting();
	return raw === undefined ? structuredClone(ROUTING_DEFAULTS) : parseRouting(raw);
};
