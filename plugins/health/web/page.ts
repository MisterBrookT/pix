// The Health page: the inspector section `health` (brook 2027-01-01: "What happened" and "The rules"). It shows the last saved
// view (GET /api/health/alerts, alerts.ts AlertsData) with its time, read when the section opens and once a minute while it is open.
export default String.raw`
{const box=document.createElement('div');box.className='hl';inspSection('health','Health','inspHealth',box,'monitor');$('inspHealth').hidden=false;
const two=n=>String(n).padStart(2,'0'),clock=t=>{const d=new Date(t);return two(d.getHours())+':'+two(d.getMinutes())};
const day=t=>{const d=new Date(t),n=new Date(),y=new Date(n.getFullYear(),n.getMonth(),n.getDate()-1);return d.toDateString()===n.toDateString()?'Today':d.toDateString()===y.toDateString()?'Yesterday':d.toLocaleDateString('en',{weekday:'short',day:'numeric',month:'short'})};
const ended=h=>h.state==='open'?'Open':h.state==='told'?'Told once':'Fixed'+(h.over?' '+(day(h.over)===day(h.at)?'':day(h.over)+' ')+clock(h.over):'');
const whom=h=>h.to?'Sent to '+h.to+(h.handed?', handed to '+h.handed.to:''):'Only on this page';
const row=(h,other)=>'<details class="hl-row" data-state="'+h.state+'" data-key="'+esc(h.from+' '+h.key+' '+h.at)+'"><summary><span class="hl-top"><b>'+esc(h.name)+'</b><i>'+ended(h)+'</i></span><span class="hl-text">'+esc(h.text)+'</span><small>'+clock(h.at)+', '+esc(other?h.from+' to '+h.to:whom(h).replace(/^[SO]/,c=>c.toLowerCase()))+'</small></summary></details>';
/* Open ones first, then by day. */
const list=(rows,other)=>{let last='';return rows.map(h=>{const head=h.state==='open'?'Open now':day(h.at),d=head===last?'':'<h3>'+head+'</h3>';last=head;return d+row(h,other)}).join('')};
const rule=r=>'<div class="hl-rule'+(r.on?'':' off')+'"><span class="hl-top"><b>'+esc(r.name)+'</b><i>'+(r.on?'On':'Page only')+'</i></span><span>'+esc(r.text)+'</span><small>'+(r.times?r.times+'× in 7 days':'Not in 7 days')+'</small></div>';
const READ_MS=60000; /* the checks run every 10 minutes; a minute is soon enough */
let on=false,tab='happened',data=null,time='',timer=0,problem='';
const paint=()=>{const kept=new Set([...box.querySelectorAll('details[open]')].map(x=>x.dataset.key)),d=data;
  box.innerHTML='<div class="hl-tabs" role="tablist">'+[['happened','What happened'],['rules','The rules']].map(([k,t])=>'<button type="button" role="tab" data-hl="'+k+'" aria-selected="'+(tab===k)+'">'+t+'</button>').join('')+'</div>'
  +(problem?'<p class="hl-bad" role="status">'+esc(problem)+'</p>':'')+(d?.problem?'<p class="hl-bad" role="status">'+esc(d.problem)+'</p>':'')
  +(!d?(problem?'':'<p class="hl-note">Loading</p>'):tab==='rules'
    ?'<p class="hl-note">Alerts go to '+esc(d.receiver||'nobody')+'. Limits and on/off: ~/.pix/config/health.json</p>'+d.rules.map(rule).join('')
    :(d.happened.length?list(d.happened):'<p class="hl-note">Nothing in the last '+d.days+' days</p>')
      +(d.others.length?'<details class="hl-more" data-key="others"><summary>From other programs ('+d.others.length+')</summary>'+list(d.others,true)+'</details>':''))
  +(time?'<p class="hl-note">Last '+(d?.days||7)+' days, '+esc(time)+'</p>':'');
  for(const x of box.querySelectorAll('details'))if(kept.has(x.dataset.key))x.open=true};
const load=async()=>{try{const s=(await api('/api/health/alerts')).sections[0];if(s.data){data=s.data;time=(/as of .*/.exec(s.title)||[''])[0];problem=''}else problem=(s.lines||[s.title]).join(' ')}catch(e){problem='Not loaded: '+(e?.message||e)}if(on)paint()};
box.addEventListener('click',e=>{const b=e.target.closest('[data-hl]');if(b){tab=b.dataset.hl;paint();box.querySelector('[data-hl="'+tab+'"]').focus({preventScroll:true})}});
const show=v=>{if(v===on)return;on=v;clearInterval(timer);if(!on)return;paint();void load();timer=setInterval(()=>{if(!document.hidden)void load()},READ_MS)};
hooks.on('inspector',(open,id)=>{const t=inspCfgTab(id);show(!!open&&!!t&&inspKeys(t).includes('health'))});
/* About the Mac, not a session: it opens without one too. */hooks.on('inspNoSession',id=>{const t=inspCfgTab(id);return !!t&&inspKeys(t).includes('health')})}
`;
