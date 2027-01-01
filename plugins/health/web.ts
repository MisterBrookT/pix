// The health plugin's phone-page pieces: the Health page, the inspector section `health`, in the inspector's + menu until
// a tab lists it.
import type { WebPieces } from "../shared/hub-plugin.ts";
import page from "./web/page.ts";
import style from "./web/style.ts";

export const web: WebPieces = {
	css: [{ feature: "health", file: "health/web/style.ts", after: "features/workspace/css/36-workspace.ts", text: style }],
	js: [{ feature: "health", file: "health/web/page.ts", after: "features/workspace/js/36f-info.ts", text: page }],
};
