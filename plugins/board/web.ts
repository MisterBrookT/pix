// The canvas on the page: an inspector section, after the base's inspector so inspSection and its hooks exist;
// perfect-freehand comes first as the global `freehand`.
import type { WebPieces } from "../shared/hub-plugin.ts";
import freehand from "./web/freehand.ts";
import board from "./web/board.ts";
import style from "./web/style.ts";

export const web: WebPieces = {
	css: [{ feature: "board", file: "board/web/style.ts", after: "style:workspace", text: style }],
	js: [
		{ feature: "board", file: "board/web/freehand.ts", after: "script:info", text: freehand },
		{ feature: "board", file: "board/web/board.ts", after: "script:info", text: board },
	],
};
