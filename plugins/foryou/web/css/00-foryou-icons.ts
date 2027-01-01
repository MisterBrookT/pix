// 4u CSS that sat in core/css/12-icons.ts (feed cards); repo split PR 1b, brook 12-10.
// The first rules were phi's until 2027-01-02; they style only parts of 4u, so they are here now, unchanged.
export default String.raw`
.mem-hint{color:var(--muted);font-size:var(--size);padding:4px 16px 0}
.mem-h{font-size:var(--size);color:var(--muted);font-weight:600;margin:14px 16px 4px}
.mem-ch{display:flex;gap:10px;align-items:flex-start;padding:8px 16px;border-top:1px solid var(--line)}
.mem-ch>div{flex:1;min-width:0}
.mem-ch small{color:var(--muted);font-size:var(--size)}
.actions #sheetBody .mem-ch p{margin:2px 0 0;padding:0;font-size:var(--size);color:var(--text)}
#sheetBody .mem-ch p.gone{text-decoration:line-through;color:var(--muted)}
.mem-ch p.gone{text-decoration:line-through;color:var(--muted)}
.mem-ch.new{background:var(--pill)}
.actions .mem-ch button{display:block;width:auto;flex:none;min-height:40px;padding:0 12px;border:0;border-radius:10px;background:var(--pill);font-size:var(--size);text-align:center}
.mem-card{border-top:1px solid var(--line);padding:0 16px}
.mem-card summary{min-height:44px;display:flex;align-items:center;cursor:pointer;font-weight:500}
.mem-card pre{white-space:pre-wrap;font:var(--size)/1.45 inherit;margin:0 0 10px}
.tl-pdot{display:none!important}
.foryou{max-width:640px;margin:0 auto;padding:0 2px}.fy-head h1{font-size:var(--size);font-weight:700;letter-spacing:-.02em;margin:0}.fy-head p{margin:2px 0 0;color:var(--muted)}.fy-sec{display:flex;justify-content:space-between;font-size:var(--size);font-weight:500;color:var(--muted);margin:22px 6px 8px}.fy{background:var(--field);border:1px solid var(--line);border-radius:20px;padding:15px 16px;margin:0 0 10px}.fy-meta{display:flex;align-items:center;gap:7px;font-size:var(--size);color:var(--muted)}.fy-src{width:20px;height:20px;border-radius:6px;display:grid;place-items:center;font-size:var(--size);color:var(--palette-white);font-weight:700;background:var(--palette-src-default);flex:none}.fy-src.feishu{background:var(--palette-src-feishu)}.fy-src.mail,.fy-src.gmail{background:var(--palette-src-mail)}.fy-src.wechat{background:var(--palette-src-wechat)}.fy-src.dingtalk{background:var(--palette-src-dingtalk)}.fy b{display:block;margin:8px 0 3px;font-size:var(--size);font-weight:650;line-height:1.3}.fy p{margin:0;color:var(--text);opacity:.78;font-size:var(--size);line-height:1.4}.fy-next{margin-top:10px;padding:9px 11px;border-radius:12px;background:var(--pill);font-size:var(--size);line-height:1.35}.fy-next span{display:block;color:var(--muted);font-size:var(--size);margin-bottom:1px}.fy-acts{display:flex;gap:8px;margin-top:12px}.fy-acts button{height:42px;padding:0 18px;border-radius:12px;font-weight:600;font-size:var(--size)}.fy-acts .do{flex:1;background:var(--accent);color:var(--bg)}.fy-acts .drop{padding:0 14px;color:var(--muted)}.fy-acts button:disabled{opacity:.5}.fy-mini{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:var(--field);border:1px solid var(--line);border-radius:16px;padding:11px 14px;margin:0 0 8px;font-size:var(--size);color:var(--text)}.fy-mini span{flex:1;min-width:0}.fy-mini small{display:block;color:var(--muted);font-size:var(--size)}`;
