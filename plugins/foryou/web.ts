// 4u on the phone page: its pieces, through the public web API (core/hub-plugin.ts WebPieces). The page builder
// (plugins/remote/web/build.ts) places each one right after the base piece it names, so the page is the same as before.
import type { WebPieces } from "../shared/hub-plugin.ts";
import fyCssSessions from "./web/css/00-foryou-sessions.ts";
import fyCssChat from "./web/css/00-foryou-chat.ts";
import fyCssStrip from "./web/css/00-foryou-strip.ts";
import fyCssIcons from "./web/css/00-foryou-icons.ts";
import fyCssColours from "./web/css/00-foryou-colours.ts";
import c06 from "./web/css/04-feed-detail.ts";
import c09 from "./web/css/07-foryou-ask.ts";
import c16 from "./web/css/13b-timeline.ts";
import c17 from "./web/css/13c-foryou-detail.ts";
import c24 from "./web/css/19-foryou-feed.ts";
import c24b from "./web/css/19b-foryou-log.ts";
import c24c from "./web/css/19c-people.ts";
import c27 from "./web/css/22-job-cards.ts";
import cssInsp from "./web/css/36-strip-in-inspector.ts";
import j05 from "./web/js/04b-foryou-time.ts";
import j07 from "./web/js/06-live-strip.ts";
import jInsp from "./web/js/36-inspector-section.ts";
import j08 from "./web/js/07a-timeline.ts";
import jHooks from "./web/js/02b-foryou-hooks.ts";
import j09 from "./web/js/07b-foryou-feed.ts";
import j09b from "./web/js/07c-foryou-log.ts";
import j09c from "./web/js/07d-people.ts";
import jAct from "./web/js/07e-foryou-act.ts";
import jMem from "./web/js/17-memory-sheet.ts";
import j20 from "./web/js/16-foryou-click.ts";

export const web: WebPieces = {
	css: [
		{ feature: "foryou", file: "foryou/web/css/00-foryou-colours.ts", after: "style:theme", text: fyCssColours },
		{ feature: "foryou", file: "foryou/web/css/00-foryou-sessions.ts", after: "style:sessions", text: fyCssSessions },
		{ feature: "foryou", file: "foryou/web/css/00-foryou-chat.ts", after: "style:chat", text: fyCssChat },
		{ feature: "foryou", file: "foryou/web/css/00-foryou-strip.ts", after: "style:strip", text: fyCssStrip },
		{ feature: "foryou", file: "foryou/web/css/00-foryou-icons.ts", after: "style:icons", text: fyCssIcons },
		{ feature: "foryou", file: "foryou/web/css/04-feed-detail.ts", after: "style:chat", text: c06 },
		{ feature: "foryou", file: "foryou/web/css/07-foryou-ask.ts", after: "style:composer", text: c09 },
		{ feature: "foryou", file: "foryou/web/css/13b-timeline.ts", after: "style:icons", text: c16 },
		{ feature: "foryou", file: "foryou/web/css/13c-foryou-detail.ts", after: "style:icons", text: c17 },
		{ feature: "foryou", file: "foryou/web/css/19-foryou-feed.ts", after: "style:snip", text: c24 },
		{ feature: "foryou", file: "foryou/web/css/19b-foryou-log.ts", after: "style:snip", text: c24b },
		{ feature: "foryou", file: "foryou/web/css/19c-people.ts", after: "style:snip", text: c24c },
		{ feature: "foryou", file: "foryou/web/css/36-strip-in-inspector.ts", after: "style:workspace", text: cssInsp },
		{ feature: "foryou", file: "foryou/web/css/22-job-cards.ts", after: "style:passkey", text: c27 },
	],
	js: [
		{ feature: "foryou", file: "foryou/web/js/02b-foryou-hooks.ts", after: "script:stream", text: jHooks },
		{ feature: "foryou", file: "foryou/web/js/04b-foryou-time.ts", after: "script:doodle", text: j05 },
		{ feature: "foryou", file: "foryou/web/js/06-live-strip.ts", after: "script:doodle", text: j07 },
		{ feature: "foryou", file: "foryou/web/js/07a-timeline.ts", after: "script:doodle", text: j08 },
		{ feature: "foryou", file: "foryou/web/js/07b-foryou-feed.ts", after: "script:doodle", text: j09 },
		{ feature: "foryou", file: "foryou/web/js/07c-foryou-log.ts", after: "script:doodle", text: j09b },
		{ feature: "foryou", file: "foryou/web/js/07d-people.ts", after: "script:doodle", text: j09c },
		{ feature: "foryou", file: "foryou/web/js/07e-foryou-act.ts", after: "script:doodle", text: jAct },
		{ feature: "foryou", file: "foryou/web/js/16-foryou-click.ts", after: "script:shell", text: j20 },
		{ feature: "foryou", file: "foryou/web/js/36-inspector-section.ts", after: "script:inspector", text: jInsp },
		{ feature: "foryou", file: "foryou/web/js/17-memory-sheet.ts", after: "script:sheets", text: jMem },
	],
};
