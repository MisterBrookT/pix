// The Health page (web/page.ts), in the theme's own colours and the inspector's sizes.
export default String.raw`
.hl{padding:0 8px 16px;font-size:var(--size-sm);color:var(--text)}
.hl-tabs{display:flex;gap:2px;margin:2px 0 10px;padding:2px;border-radius:9px;background:var(--hover-fill)}
.hl-tabs button{flex:1;min-height:32px;padding:2px 4px;border:0;border-radius:7px;overflow-wrap:normal;line-height:1.2;background:none;color:var(--muted);font:inherit}
@media(pointer:coarse){.hl-tabs button{min-height:44px}}
.hl-tabs button[aria-selected="true"]{background:var(--field);color:var(--text);font-weight:500}
.hl h3{margin:14px 0 2px;font-size:var(--size-sm);font-weight:500;color:var(--muted)}
.hl-row,.hl-rule{border-bottom:1px solid var(--line)}
.hl{overflow-wrap:anywhere}.hl-row summary,.hl-rule{display:grid;grid-template-columns:minmax(0,1fr);gap:3px;padding:9px 0;list-style:none}
.hl-row summary{cursor:pointer}.hl-row summary::-webkit-details-marker{display:none}
.hl-top{display:flex;gap:0 8px;align-items:baseline}
.hl-top b{flex:1;font-weight:600;min-width:0;overflow-wrap:break-word}.hl-top i{flex:0 1 auto;max-width:50%;text-align:right;overflow-wrap:normal;font-style:normal;color:var(--muted)}
.hl-row[data-state="open"] .hl-top i{color:var(--palette-urgent);font-weight:600}
.hl-text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.hl-row[open] .hl-text{display:block}
.hl small,.hl-note{color:var(--muted);font-size:var(--size-sm)}
.hl-rule.off b{color:var(--muted)}
.hl-note{margin:8px 0}.hl-bad{margin:8px 0;padding:8px 10px;border-radius:8px;background:var(--palette-warn-wash);color:var(--palette-urgent)}
.hl-more{margin-top:14px}.hl-more>summary{min-height:32px;display:flex;align-items:center;cursor:pointer;color:var(--muted)}
@media(pointer:coarse){.hl-more>summary{min-height:44px}}
`;
