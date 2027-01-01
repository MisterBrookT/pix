// @area board @speed commit
// @passes-on-base moved out of flow-board.test.mjs unchanged: it needs the npm package, which an installed pix does not have, and no phi
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("the vendored perfect-freehand is the npm 1.2.3 copy", () => {
	const npm = readFileSync(new URL("../../node_modules/perfect-freehand/dist/esm/index.mjs", import.meta.url), "utf8").replace(/\n\/\/# sourceMappingURL.*$/, "").replace(/export\{[^}]*\};?\s*$/, "");
	assert.ok(readFileSync(new URL("../../plugins/board/web/freehand.ts", import.meta.url), "utf8").includes(npm));
});
