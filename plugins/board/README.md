# board

The Canvas section of the phi page's inspector: a drawing per session, with Apple Pencil, mouse or finger.

- **Turn it on:** add a tab with the section `canvas` in Settings > Inspector. Without one nothing is loaded.
- **Into the message:** the arrow button saves the drawing and puts the path of its PNG into the message box, so Pi can read it.
- **Sync:** every open page shows each finished stroke. If two pages draw at once, both strokes stay; undo, erase and clear take off only strokes that page has seen.
- **Files:** `~/.phi/boards/session-<session id>.json` (the strokes) and `.png`.

Check: `node scripts/test.mjs --browser tests/board/flow-board.test.mjs`.
