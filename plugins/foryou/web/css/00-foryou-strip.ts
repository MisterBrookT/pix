// 4u CSS that sat in core/css/09-model-chip-strip.ts (brook 11-09: every 4u strip row has the Waiting row's look); repo split PR 1b.
// The first rules were phi's until 2027-01-02; they style only parts of 4u, so they are here now, unchanged.
export default String.raw`
.live-strip{margin:0 0 8px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.lv-h{display:flex;align-items:center;justify-content:space-between;min-height:34px;padding:0 4px;color:var(--muted);font-size:var(--size)}
.lv-h .lv-fold{display:inline-flex;align-items:center;gap:4px;color:var(--muted);font-weight:400}
.lv-fold svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.lv-h button{min-height:34px;padding:0 4px;border:0;background:none;color:var(--text);font:inherit;font-weight:500;cursor:pointer}
.lv{display:flex;align-items:center;gap:4px;min-height:44px;padding:0 0 0 4px;border-top:1px solid var(--line);cursor:pointer}
.lv.lv-busy{opacity:.45}
.lv-bar{color:var(--text)}
.lv-bar button{margin-left:6px}
.lv-drop{color:var(--text)!important;font-weight:600}
.lv-undo{border:0;background:none;color:var(--text);font:inherit;font-weight:600;padding:0 4px;cursor:pointer}
.lv-cur{background:var(--pill)}
[data-fy].lv-cur{outline:1px solid var(--line);outline-offset:2px;border-radius:12px}
[data-fy].lv-on{position:relative}
[data-fy].lv-on::before{content:'✓';position:absolute;left:-14px;top:12px;color:var(--text)}
.lv-mk{display:inline-block;min-width:1.2em;color:var(--text)}
.lv-on{background:var(--pill)}
.lv{-webkit-touch-callout:none;user-select:none}
.lv p{flex:1;min-width:0;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:var(--size)}
.lv p b{font-weight:600}
.lv-ic{flex:none;width:40px;height:40px;display:grid;place-items:center;border:0;background:none;color:var(--muted);cursor:pointer;padding:0}
.lv-ic svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
#form .live-strip{border-bottom:0;margin-bottom:0}
#form .live-strip .lv-h{margin-left:var(--text-x,4px);padding-left:0}
#form .live-strip .lv-h .lv-fold{padding-left:0}
.sr-card{cursor:pointer}
.live-strip:has(> .sr-card:only-child){margin:0;border:0}
#liveStrip .fy-row{min-height:1.5em;padding:0;border-top:0;gap:8px}#liveStrip .fy-row p{font-size:inherit}#liveStrip .fy-row .lv-ic{width:28px;height:1.5em}#liveStrip .sr-from{color:var(--muted);margin-right:.5em;font-size:.85em}`;
