// A page for pix's own pieces, without phi. It has what `pixInterface.page` in package.json lists and nothing more: a piece that
// uses another name of phi's page fails here. The names behave as on phi's page, only plainer (no design, no chat).
// tests/stand-in/page.test.mjs holds it to the list. phi checks the same list on its real page.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
export const contract = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).pixInterface.page;

/** The places, in the order the page has them. */
export const PLACES = ["style:theme", "style:sessions", "style:chat", "style:composer", "style:strip", "style:icons", "style:snip", "style:workspace", "style:passkey",
	"script:stream", "script:doodle", "script:keys", "script:shell", "script:sheets", "script:inspector", "script:info"];

const SIZES = { "--size": "16px", "--size-sm": "13px", "--font-ui": "sans-serif", "--font-heading": "sans-serif", "--palette-shadow": "0 0 2px #888", "--palette-card-shadow": "none" };
const color = name => /bg|card|field|soft|fill|wash|white|from|to$/.test(name) ? "#fff" : /line/.test(name) ? "#ccc" : "#222";
const style = () => `:root{${contract.vars.map(v => `${v}:${SIZES[v] ?? color(v)}`).join(";")}}
*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;font:var(--size) var(--font-ui)}
#sheet{position:fixed;inset:10% 0 0;overflow:auto;background:#fff;z-index:50}
/* as narrow as phi's: a section is 382 px wide on the iPhone and 164 on the iPad; wider would hide text that does not fit */
#inspector{position:fixed;inset:0;padding:0 10px;overflow:auto;background:#fff;z-index:20}@media(min-width:1000px){#inspector{left:auto;width:184px}}`;

const body = `<aside id="sessions"></aside><main><div id="messages"></div><p id="composerStatus" hidden></p><textarea id="input"></textarea><div id="mentionList" hidden></div></main>
<div id="fileView" hidden></div><div id="sheet" role="dialog" hidden><p id="sheetTitle"></p><div id="sheetBody"></div></div>`;

const LET = ["active", "current", "inspCfg", "newChat", "sessions"]; // the page and pix's pieces see them change
const script = () => `let active=localStorage.standInActive||'',current=null,sessions=[],newChat=null;
let inspCfg=[{name:'Info',sections:['info']},{name:'Board',sections:['board']},{name:'Files',sections:['files']}];
const {${contract.names.filter(n => !LET.includes(n)).join(",")}}=(()=>{
const token=new URLSearchParams(location.hash.slice(1)).get('token')||'',$=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hooks={l:{},on(n,f){(this.l[n]||(this.l[n]=[])).push(f)},run(n,...a){let r;for(const f of this.l[n]||[]){const v=f(...a);if(r===undefined)r=v}return r}};
const api=async(path,o={})=>{const r=await fetch(path,{...o,headers:{authorization:'Bearer '+token,'content-type':'application/json',...o.headers}}),v=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(v.error||'HTTP '+r.status),{status:r.status});return v};
const scr=k=>Array.isArray(current?.screen)?current.screen.find(r=>r.kind===k)?.[k]:undefined;
const composerStatus=t=>{$('composerStatus').textContent=t;$('composerStatus').hidden=!t};
const sheet=(title,html)=>{$('sheetTitle').textContent=title;$('sheetBody').innerHTML=html;$('sheet').hidden=!title};
const waitDoodle=(busy,label)=>'<div class="doodle'+(busy?' busy':'')+'" role="status" aria-label="'+(busy?'Loading':label)+'"></div>';
const setDrawer=on=>document.body.classList.toggle('open',on);
const renderList=()=>{hooks.run('list');$('sessions').innerHTML=sessions.map(s=>'<button data-id="'+esc(s.id)+'">'+esc(s.name)+(s.card?' '+esc(hooks.run('cardLabel')||''):'')+'</button>').join('')};
const open=async id=>{newChat=null;active=localStorage.standInActive=id;setDrawer(false);current=sessions.find(s=>s.id===id)||null;renderList();hooks.run('model');changed()};
/* keys */
const keys=[],keyRun={},code=e=>e.code||(e.key?.length===1?'Key'+e.key.toUpperCase():e.key),combo=e=>[e.ctrlKey&&'Ctrl',e.altKey&&'Alt',e.metaKey&&'Meta',e.shiftKey&&'Shift',code(e)].filter(Boolean).join('+');
const keyAdd=(after,[id,label,help,scope,list])=>{keys.push({id,label,help,scope,keys:list})};
const keyIs=(e,id)=>!!keys.find(k=>k.id===id)?.keys.some(k=>(k.startsWith('Mod+')?['Meta'+k.slice(3),'Ctrl'+k.slice(3)]:[k]).includes(combo(e)));
addEventListener('keydown',e=>{const k=keys.find(k=>k.scope==='global'&&keyIs(e,k.id));if(k&&keyRun[k.id]&&keyRun[k.id](e)!==false)e.preventDefault()});
const paletteOpen=async items=>{const d=document.createElement('div');d.setAttribute('role','listbox');for(const i of items||[]){const b=document.createElement('button');b.textContent=i.title;b.onclick=()=>{d.remove();i.handler()};d.append(b)}document.body.append(d)};
/* inspector */
const box=document.createElement('aside'),watchers=[],added=[],state={open:false,tab:'info'},idOf=t=>t.name.toLowerCase();box.id='inspector';box.hidden=true;box.innerHTML='<div role="tablist"></div>';document.body.append(box);
const inspOverlay=()=>matchMedia('(max-width:999px)').matches,wsWatch=f=>{watchers.push(f)};
const inspKeys=t=>t.sections,inspCfgTab=id=>inspCfg.find(t=>idOf(t)===id),inspTabOf=key=>{const t=inspCfg.find(t=>t.sections.length===1&&t.sections[0]===key)||inspCfg.find(t=>t.sections.includes(key));return t&&idOf(t)};
const inspSection=(key,label,id,el)=>{const s=document.createElement('section');s.id=id;s.dataset.inspSec=key;s.setAttribute('aria-label',label);s.innerHTML='<h2>'+esc(label)+'</h2>';s.append(el);box.append(s);added.push(s);paint()};
const paint=()=>{const show=state.open&&(!!current||!!newChat||!!hooks.run('inspNoSession',state.tab)),t=inspCfgTab(state.tab);box.hidden=!show;
  box.firstChild.innerHTML=inspCfg.map(t=>'<button role="tab" data-insp-tab="'+esc(idOf(t))+'" aria-selected="'+(idOf(t)===state.tab)+'">'+esc(t.name)+'</button>').join('');
  for(const s of added)s.hidden=!t||!t.sections.includes(s.dataset.inspSec);hooks.run('inspector',show,state.tab)};
const changed=()=>{paint();for(const f of watchers)f()};
const inspGo=ev=>{const ids=inspCfg.map(idOf),last=ids.includes(state.tab)?state.tab:ids[0],t=ids.includes(ev.tab)?ev.tab:last,now={tab:[true,t],open:[true,t],close:[false,last],toggle:state.open&&last===t?[false,last]:[true,t]}[ev.type];
  if(!now)throw new Error('inspGo: '+ev.type);[state.open,state.tab]=now;changed()};
const inspApply=tabs=>{if(Array.isArray(tabs)&&tabs.length)inspCfg=tabs;changed()};
box.onclick=e=>{const b=e.target.closest('[data-insp-tab]');if(b)inspGo({type:'open',tab:b.dataset.inspTab})};
/* what the page does by itself, after pix's pieces are there */
addEventListener('DOMContentLoaded',()=>{
  const ev=new EventSource('/api/events?token='+encodeURIComponent(token));
  ev.addEventListener('sessions',e=>{sessions=JSON.parse(e.data);const now=sessions.find(s=>s.id===active);if(now)current=now;renderList();hooks.run('model');changed()});
  ev.onerror=()=>hooks.run('offline',true);hooks.run('stream',ev);
  $('input').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void hooks.run('submit',$('input').value.trim())}});
  const view=new URLSearchParams(location.search).get('view'),at=new URLSearchParams(location.hash.slice(1)).get('open');if(view)hooks.run('openView',view);if(at)hooks.run('openOnLoad',at);
});
return {${contract.names.filter(n => !LET.includes(n)).join(",")}};
})();`;

/** The `web` of every installed plugin of this repo. */
export async function ownPieces() {
	const webs = [];
	for (const p of readdirSync(join(root, "plugins")).sort()) if (existsSync(join(root, "plugins", p, "web.ts"))) webs.push((await import(join(root, "plugins", p, "web.ts"))).web);
	return { css: webs.flatMap(w => w.css), js: webs.flatMap(w => w.js) };
}

/** Each piece goes right after its place; two at one place keep their order. */
function inOrder(pieces, kind) {
	const lost = pieces.find(p => !PLACES.includes(p.after) || !p.after.startsWith(kind));
	if (lost) throw new Error(`web piece ${lost.file}: no place ${lost.after}`);
	return PLACES.flatMap(place => pieces.filter(p => p.after === place)).map(p => p.text).join("\n");
}

export function buildPage(pieces) {
	return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${style()}\n${inOrder(pieces.css, "style:")}</style></head><body>${body}
<script>${script()}\n${inOrder(pieces.js, "script:")}</script></body></html>`;
}
