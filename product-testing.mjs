// Read-only product testing for Sales. Keep all inventory and lab data in memory only.
const esc = value => String(value).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const qty = x=>Number(x).toLocaleString('en-US');
const sum = rows=>rows.reduce((n,x)=>n+x.qty,0);
const pct = (n,d=2)=>Number(n).toFixed(d)+'%';
const day = date=>new Date(date+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
const zone='America/Los_Angeles';
const stamp = date=>Number.isFinite(Date.parse(date))?new Date(date).toLocaleString('en-US',{timeZone:zone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Unknown';
const pacific=new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',hourCycle:'h23'});
// Compare calendar slots in Pacific time, even for a viewer in another time
// zone or when the overnight pause crosses a daylight saving change.
function calendarMinute(time){
  const p=Object.fromEntries(pacific.formatToParts(time).map(({type,value})=>[type,Number(value)]));
  return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute)/60000;
}
export function inventoryStatus(inventory,synced,now=Date.now()){
  const local=calendarMinute(now),midnight=local-local%1440;
  // Daily imports start at :52 from 4 AM through 5 PM. Allow 18 minutes
  // for both downloads and publication before requiring that snapshot.
  const minute=local-midnight;
  const hour=Math.floor((minute-52-18)/60);
  const due=hour<4 ? midnight-1440+17*60+52 : midnight+Math.min(hour,17)*60+52;
  const overnight=minute<4*60+52 || minute>=18*60+10;
  const late=[];
  for(const [name,date] of [['Distru',inventory.distru],['Nabis',inventory.nabis]]){
    const time=Date.parse(date);
    if(!Number.isFinite(time) || time>now+300000 || calendarMinute(time)<due)late.push(name);
  }
  const age=now-Date.parse(synced);
  if(!(age>=-300000 && age<75*60000))late.push('Terps sync');
  return {expired:late.length>0,overnight,late};
}
const measured = item=>/^\d/.test(item[1]);
const top = lab=>lab.items.filter(measured).slice(0,3);
const groups = {Retail:'On hand',Samples:'Samples',History:'History',Review:'Results unavailable'};
const labels = {all:'All results',...groups};
const norm = value=>String(value).toLowerCase().replace(/α/g,'alpha').replace(/β/g,'beta').replace(/δ/g,'delta')
  .replace(/γ/g,'gamma').replace(/[^a-z0-9]/g,'');
const aliases = {'3.5g Jar':'Jar','1.5g Sample':'Pouch','1g Pre-roll':'1g single','5 × 0.7g Pre-roll':'5-pack','1g Vape':'Vape'};

export function searchIndex(r){
  const l=r.lab;
  const terms=[r.name,r.fmt,r.b,r.name+' '+r.fmt,r.n?.sku,aliases[r.fmt],...r.hold.map(x=>x.tag),
    ...[...r.d,...(r.n?.refs||[]),...r.history].flatMap(x=>[x.manifest,...x.path])];
  if(r.fmt.startsWith('5')) terms.push('5pk','pre-roll');
  if(r.fmt.includes('Sample')) terms.push('Budtender sample pouch');
  if(l) terms.push(l.source,l.sample,l.id,l.manifest,...l.items.filter(measured).map(x=>x[0]));
  return terms.filter(Boolean).map(norm);
}
export function matches(index,query){
  return query.split(/\s+/).map(norm).filter(Boolean).every(term=>index.some(value=>value.includes(term)));
}
export function summary(r){
  if(!r.lab || r.group==='Review') return '';
  const l=r.lab;
  return [`${r.name} · ${r.fmt} · Batch ${r.b}`,
    `Total terpenes ${pct(l.total)} · Total THC ${pct(l.thc)}`,
    top(l).map(([name,value])=>name+' '+pct(value,3)).join(' · '),
    `Excelbis Labs · ${day(l.date)}${r.past?' · Historical batch':''}`].join('\n');
}
function link(l,text='Open COA',label='Open COA'){
  return `<a aria-label="${esc(label)}" href="https://drive.google.com/file/d/${encodeURIComponent(l.file)}/view" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`;
}
function heading(r){
  return `<div class="row"><strong class="name">${esc(r.name)}</strong><span class="fmt">${esc(r.fmt)}</span></div><code>${esc(r.b)}</code>`;
}
const line=(k,v)=>`<div class="row"><span>${k}</span><span>${v}</span></div>`;
// Nabis reports a batch balance. Distru reservations are reconciled against
// released packages and open order lines by the feed. Never split them pro rata.
const interval=(lo,hi)=>lo===hi?qty(lo):qty(lo)+'–'+qty(hi);
function balance(r,source){
  if(r.past)return null;
  if(source==='nabis'){
    if(!r.n)return null;
    const {qty:count,avail}=r.n;
    return {count,low:Math.max(0,avail),high:Math.max(0,avail),short:Math.max(0,-avail)};
  }
  if(!r.d.length)return null;
  const count=sum(r.d),a=r.allocation;
  if(a && Number.isInteger(a.low) && Number.isInteger(a.high) && a.low>=0 && a.low<=a.high && a.high<=count){
    return {count,low:a.low,high:a.high};
  }
  return {count,low:null,high:null};
}
function stockNote(r,d){
  if(!d)return '';
  const a=r.allocation;
  if(d.low==null)return 'Distru’s order and inventory records don’t reconcile. Only the on-hand count is confirmed.';
  if(d.low!==d.high){
    const min=d.count-d.high,max=d.count-d.low;
    const unit=r.fmt.includes('Jar')?'jar':'unit';
    const units=n=>qty(n)+' '+unit+(n===1?'':'s');
    const pending=a.unassigned===r.res?`Distru hasn’t assigned ${r.res===1?'it':'them'} to a batch yet`:
      `${units(a.unassigned)} still ${a.unassigned===1?'needs':'need'} a batch`;
    return `<div class="offer"><b>Distru availability</b>
      ${line('This batch only',d.low?'At least '+units(d.low):'None guaranteed')}
      ${line('Any of the '+qty(a.batches)+' batches',units(r.skuActive-r.res)+' total')}
      </div>Of the ${units(r.skuActive)} across all ${qty(a.batches)} batches, <b>${qty(r.res)} ${r.res===1?'is':'are'} reserved in total</b>.
      ${pending}, so ${qty(min)} to ${qty(max)} could come from this batch.`;
  }
  if(a.held && r.res)return `Distru has ${qty(a.held)} more units of this product on hold. They’re excluded from availability.`;
  return '';
}
export function stock(r,detail,expired){
  if(r.past)return `<div class="past">History · Last in stock ${day(r.last)}</div>`;
  if(expired)return '<div class="warning">Stock update overdue</div>';
  const n=balance(r,'nabis'),d=balance(r,'distru');
  function row(label,value){
    if(!value)return '';
    const {count,low,high,short}=value;
    const reserved=low==null || high>count?'–':short?qty(count+short):interval(count-high,count-low);
    const available=low==null?'–':interval(low,high);
    return `<tr><th scope="row">${label}</th><td>${qty(count)}</td><td>${reserved}</td><td>${available}</td></tr>`;
  }
  const table=n||d?`<table aria-label="Batch inventory"><thead><tr><th>Source</th><th>On hand</th><th>Reserved</th><th>Available</th></tr></thead>
    <tbody>${row('Nabis',n)}${row('Distru',d)}</tbody></table>`:'';
  const notes=[];
  if(r.n?.avail<0)notes.push(`Nabis reports ${qty(-r.n.avail)} more units committed than on hand.`);
  else if(r.n?.avail>r.n?.qty)notes.push('Nabis reports more available than on hand. The reserved count is unknown.');
  if(r.q)notes.push(`Nabis · ${qty(r.q)} quarantined`);
  if(r.hold.length)notes.push(`Distru · ${qty(sum(r.hold))} on hold`);
  if(d && (detail || d.low==null || d.low!==d.high))notes.push(stockNote(r,d));
  return `<div class="stock">${table}${notes.filter(Boolean).map(note=>`<div class="supplyNote">${note}</div>`).join('')}</div>`;
}

const labSteps={
  unsubmitted:['Not submitted','Metrc shows no lab submission.'],
  manifest:['Transfer created','A lab manifest exists. Receipt is unconfirmed.'],
  submitted:['Submitted for testing','Metrc shows a test submission.'],
  received:['Lab received sample','The lab received the sample. No verified report yet.'],
  recorded:['Test record found','A test record exists. Release or report verification is still pending.'],
  mixed:['Mixed statuses','Packages in this batch have different testing statuses.']
};
function firstSeen(r,cell=false){
  const t=r.timeline;
  if(!t?.first)return cell?'–':'';
  const source=t.source==='distru'?'Distru':'Nabis';
  const days=(Date.parse(t.asOf)-Date.parse(t.first))/86400000;
  const age=days===0?'Today':days===1?'1 day ago':days>1?qty(days)+' days ago':'';
  const when=day(t.first);
  if(cell)return `${when}<small>${source}${age?' · '+age:''}</small>`;
  return `<small class="firstDate">First seen in ${source} · ${when}${age?' · '+age:''}</small>`;
}
function statusInfo(r,reviewTable=false){
  const t=r.timeline,dates=[];
  if(t?.event && t.stage==='received')dates.push('Sample received '+day(t.event));
  if(t?.event && t.stage==='manifest')dates.push('Manifest created '+day(t.event));
  if(t?.packaged)dates.push('Metrc package date '+day(t.packaged)+(t.packaged>t.asOf?' (future date)':''));
  if(t?.manufactured)dates.push('Nabis manufacture date '+day(t.manufactured));
  const note=dates.length?`<small>${dates.join(' · ')}</small>`:'';
  const seen=firstSeen(r);
  return `<span class="statusText">${esc(explanation(r))}${note}${reviewTable?`<span class="narrowDate">${seen}</span>`:seen}</span>`;
}

const reasonLabels={
  ...Object.fromEntries(Object.entries(labSteps).map(([k,v])=>[k,v[0]])),
  untested:'Not tested',quarantine:'Quarantined',license:'License mismatch',
  hold:'Inventory hold',verification:'Unverified records'
};
const explanations={
  untested:'Distru lists this batch as “Not tested.”',
  quarantine:'Nabis has this batch in quarantine.',
  license:'The license for this batch in Nabis doesn’t match our distribution license.',
  hold:'Distru has inventory on hold for testing or quarantine.'
};
const verificationNotes={
  'Receiving package unverified':'We can’t verify which package Nabis received.',
  'Awaiting Metrc package check':'The package details still need to be confirmed in Metrc.',
  'No unique passing COA with lab manifest':'We can’t match this batch to a single passing lab report and manifest.',
  'Test type or size mismatch':'The product type or size differs from the lab report.',
  'Transfer not confirmed':'We can’t confirm the transfer to Nabis.',
  'Transfer mismatch':'The transfer records for this package don’t match.',
  'Multiple inventory records. Verify the SKU and batch':'Multiple inventory records match this product and batch.',
  'Package status needs review':'The package status could not be verified in Metrc.',
  'Package identity missing':'The package ID or license could not be verified.',
  'Historical tag unconfirmed':'The original package tag could not be verified.',
  'Missing or mixed parent tags':'We can’t trace this package to a single source batch.',
  'Invalid lineage':'We can’t trace this package back to the tested batch.',
  'Changed lineage':'The package history has changed since the last check.',
  'Conflicting package lineage':'The package history points to a different tested batch.',
  'Different tested source':'The package history points to a different tested batch.',
  'Conflicting tested batches':'This batch has conflicting lab records.',
  'Multiple tested batches':'This package matches more than one tested batch.'
};
function reasonKey(r){
  if(Object.hasOwn(labSteps,r.timeline?.stage))return r.timeline.stage;
  if(Object.hasOwn(reasonLabels,r.reason))return r.reason;
  // Older snapshots only identify a general hold. Do not infer a test outcome.
  if(r.note==='Testing or quarantined. Results withheld.')return 'hold';
  if(r.q && r.note==='Quarantined. Results withheld.')return 'quarantine';
  return 'verification';
}
function explanation(r){
  const note=(r.note||'').replace(/(?:\. Results withheld\.|\.)$/,'');
  return labSteps[reasonKey(r)]?.[1] || explanations[reasonKey(r)] || verificationNotes[note] || note || 'We can’t verify a lab report for this package.';
}
const reviewHelp=`<div class="help"><strong>No action needed from Sales or BAs</strong>
  <p>Operations tracks holds and unverified reports here. A listing alone doesn’t mean a batch failed testing. <b>First seen</b> is the earliest inventory record we have.</p></div>`;
export function reasonChoices(rows,active){
  const counts=new Map();
  for(const r of rows){
    const key=reasonKey(r);
    counts.set(key,(counts.get(key)||0)+1);
  }
  const options=[['','All reasons',rows.length],...Object.entries(reasonLabels)
    .filter(([k])=>counts.has(k)).map(([k,v])=>[k,v,counts.get(k)])];
  return counts.size>1?`<div class="choices" role="group" aria-label="Filter by reason">${choices('reason',options,active)}</div>`:'';
}

function card(r,expired){
  const l=r.group==='Review'?null:r.lab;
  const result=l?`<div class="panel">
    <div class="total"><strong>${pct(l.total)}</strong>Total terpenes</div>
    <div class="top">${top(l).map(([k,v])=>line(esc(k),pct(v,3))).join('')}</div>
  </div>`:`<div class="warning">${statusInfo(r)}</div>`;
  return `<article>
    <button class="card" data-open="${r.i}" aria-label="${esc([r.name,r.fmt,r.b].join(' '))}">
      ${heading(r)}${result}${stock(r,false,expired)}
    </button>
    <div class="row foot"><button data-open="${r.i}">Batch details →</button>
      ${l?link(l):'<span>Results unavailable</span>'}</div>
  </article>`;
}
// Keep one row per format and batch. An absent quantity sorts after a reported zero.
const sortValue={
  az:r=>r.name, batch:r=>r.b, seen:r=>r.timeline?.first, hi:r=>r.lab?.total==null?null:Number(r.lab.total),
  thc:r=>r.lab?.thc, last:r=>r.last, new:r=>r.lab?.date,
  nabis:(r,review)=>!r.past && r.n?Math.max(0,r.n.avail):review && r.q?r.q:null,
  distru:(r,review)=>balance(r,'distru')?.low ?? (review && r.hold.length?sum(r.hold):null)
};
const descending=key=>!['az','batch','seen'].includes(key);
export function compareBatches(a,b,key,reverse=false,expired=false,review=false){
  const value=sortValue[key];
  const x=value(a,review),y=value(b,review);
  if(!(expired && (key==='nabis'||key==='distru'))){
    if((x==null)!==(y==null))return x==null?1:-1;
    if(x!=null && x!==y){
      const diff=typeof x==='number'?x-y:x.localeCompare(y,undefined,{numeric:true});
      if(diff)return descending(key)!==reverse?-diff:diff;
    }
  }
  return Number(!!a.past)-Number(!!b.past)||a.name.localeCompare(b.name)
    ||Number(b.fmt.includes('Jar'))-Number(a.fmt.includes('Jar'))||a.fmt.localeCompare(b.fmt)
    ||(b.lab?.date||'').localeCompare(a.lab?.date||'')||a.b.localeCompare(b.b);
}
function quantities(r,expired,review){
  if(r.past)return `<td colspan="2" class="archive">History<small>Last stocked ${day(r.last)}</small></td>`;
  if(expired)return '<td colspan="2" class="notice">Update overdue</td>';
  function cell(value,held){
    let html='';
    if(value){
      const {count,low,high}=value;
      const available=low==null?'Unknown':interval(low,high);
      html=`<b>${available}${review && low!=null?' available':''}</b><small>${qty(count)} on hand</small>`;
    }
    if(held)html+=`<small class="notice">${qty(held)} on hold</small>`;
    return `<td class="num">${html||'–'}</td>`;
  }
  return cell(balance(r,'nabis'),r.q)+cell(balance(r,'distru'),sum(r.hold));
}
export function batchTable(rows,{group,sort,reverse},expired){
  const history=group==='History',review=group==='Review';
  function header(key,label,cls=''){
    const active=sort===key;
    const down=descending(key)!==reverse;
    return `<th scope="col" class="${cls}"${active?' aria-sort="'+(down?'descending':'ascending')+'"':''}>
      <button data-sort="${key}"><span>${label}</span><span aria-hidden="true">${active?(down?'↓':'↑'):'↕'}</span></button></th>`;
  }
  const labHeads=review?header('seen','First seen','seen')+'<th scope="col" class="reasonTitle">Why results are unavailable</th>':
    header('hi','<span class="wide">Total </span>Terps','num')+'<th scope="col">Top terpene</th><th scope="col">2nd terpene</th><th scope="col">3rd terpene</th>'+header('thc','THC','num');
  const stockHeads=history?header('last','Last in stock')+header('new','COA date'):
    expired?'<th scope="col" colspan="2">Inventory</th>':
    header('nabis',review?'Nabis':'Nabis<small>Available</small>','num')+
    header('distru',review?'Distru':'Distru<small>Available</small>','num');
  const head=header('az','Product','product')+header('batch','Batch','batch')+labHeads+stockHeads+
    (review?'':'<th scope="col" class="report">Report</th>');
  function row(r){
    const l=r.group==='Review'?null:r.lab,lead=l?top(l):[];
    const product=`<th scope="row" class="product"><button data-open="${r.i}" aria-haspopup="dialog" aria-label="${esc([r.name,r.fmt,r.b,'details'].join(' '))}">
      <strong>${esc(r.name)}</strong><small>${esc(r.fmt)}</small><code>${esc(r.b)}</code></button></th>
      <td class="batch"><code>${esc(r.b)}</code></td>${review?`<td class="seen">${firstSeen(r,true)}</td>`:''}`;
    const lab=l?`<td class="num amount">${pct(l.total)}</td>${[0,1,2].map(i=>lead[i]?
      `<td>${esc(lead[i][0])}<small>${pct(lead[i][1],3)}</small></td>`:'<td>–</td>').join('')}
      <td class="num">${l.thc==null?'–':pct(l.thc)}</td>`:
      `<td class="notice reason" colspan="${review?1:5}">${statusInfo(r,review)}</td>`;
    const supply=history?`<td class="archive">${day(r.last)}</td><td>${l?.date?day(l.date):'–'}</td>`:quantities(r,expired,review);
    const report=review?'':`<td class="report">${l?link(l,'COA','Open COA for batch '+r.b):'–'}</td>`;
    return `<tr data-index="${r.i}">${product}${lab}${supply}${report}</tr>`;
  }
  return `<div class="scroll" role="region" aria-label="Batch results" tabindex="0"><table class="batches" aria-label="${labels[group]}">
    <thead><tr>${head}</tr></thead><tbody>${rows.map(row).join('')}</tbody></table></div>`;
}


function trace(r){
  const path=x=>`<div class="ref">${x.manifest?'Manifest '+esc(x.manifest)+'<br>':''}${x.path.map(esc).join('<br>↳ ')}</div>`;
  let s='';
  if(r.n)s+=`<b>Nabis · ${esc(r.n.sku)}</b>${r.n.refs.map(path).join('')}`;
  if(r.d.length)s+='<b>Distru</b>'+r.d.map(path).join('');
  for(const h of r.hold)s+='<div class="ref">Distru hold<br>'+esc(h.tag)+'</div>';
  for(const h of r.history)s+=`<b>${h.src==='nabis'?'Nabis':'Distru'} · ${day(h.date)}</b>${path(h)}`;
  if(r.lab)s+=`<b>Lab sample · ${esc(r.lab.manifest)}</b><div class="ref">${esc(r.lab.sample)}<br>${esc(r.lab.id)}</div>`;
  return s?`<details><summary>Metrc tags and manifests</summary><div class="refs">${s}</div></details>`:'';
}
function details(r,expired){
  const l=r.group==='Review'?null:r.lab;
  if(!l) return heading(r)+`<p class="warning">${statusInfo(r)}</p>`+stock(r,true,expired)+reviewHelp+trace(r);
  const quantified=l.items.filter(measured),others=l.items.filter(x=>!measured(x));
  const rows=quantified.map(([k,v,mg])=>`<tr><td>${esc(k)}<div class="bar" style="width:${100*v/quantified[0][1]}%"></div></td><td>${esc(v)}</td><td>${esc(mg)}</td></tr>`).join('');
  const other=others.length?`<details><summary>Other analytes (${others.length})</summary>
    ${[['<LOQ','Below quantitation limit'],['ND','Not detected']].map(([v,label])=>{
      const names=others.filter(x=>x[1]===v).map(x=>esc(x[0]));
      return names.length?`<p><b>${label}</b><br>${names.join(', ')}</p>`:'';
    }).join('')}</details>`:'';
  return heading(r)+`<p>Excelbis · ${day(l.date)} · ${esc(l.type)} · Pass</p>
    <div class="stats"><div>Terpenes<b>${pct(l.total)}</b></div><div>Total THC<b>${pct(l.thc)}</b></div>
    <div>Terpenes<b>${Number(l.mg).toFixed(2)} <small>mg/g</small></b></div></div>
    <div class="actions"><button id="copy">Copy results</button>${link(l)}</div>
    <div id="copyText" role="status"></div>${stock(r,true,expired)}${trace(r)}
    <h3>Terpene panel</h3><table><thead><tr><th>Terpene</th><th>%</th><th>mg/g</th></tr></thead>
    <tbody>${rows}<tr><th>Total</th><th>${esc(l.total)}</th><th>${esc(l.mg)}</th></tr></tbody></table>${other}`;
}
const css=`
:host{display:block;container-type:inline-size;color:var(--text);font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--mint:#77dfb2;--soft:#c1b4ff;--sub:#b0b9c7}
*{box-sizing:border-box}button,input,textarea,a{color:inherit;font:inherit}button,a,summary{cursor:pointer}
button{background:none;border:0;padding:0;text-align:left}button:hover,a:hover,summary:hover{color:white}
button:focus-visible,a:focus-visible,summary:focus-visible,input:focus-visible{outline:2px solid var(--soft);outline-offset:2px}
h2,h3,p{margin:0}h2{font-size:23px;letter-spacing:-.55px}h3{font-size:17px;margin-top:18px}p,.muted{color:var(--sub);font-size:13px}
.row,.tools,.actions,.panel,.stats,.choices{display:flex;gap:10px;align-items:center}
.row,.stats{justify-content:space-between}.head{margin:4px 0 14px}.head button,.foot button,a,summary{color:var(--soft);font-weight:650;text-decoration:none}
.head button{padding:9px 0}.head p{font-size:12px;margin-top:3px}.warning{color:#ffca86;font-size:13px;margin:8px 0}
.head details{margin:4px 0 0;padding:0;border:0;font-size:12px}.head details p{max-width:62ch}
#stamp{display:flex;flex-wrap:wrap;gap:2px 16px}#stamp b{font-weight:600;color:var(--text)}
.tools{flex-wrap:wrap;margin-bottom:10px}.tools input,textarea{min-width:0;background:var(--panel);border:1px solid #424a5b;border-radius:10px;padding:11px 13px;font-size:16px;flex:1}
input::placeholder{color:var(--sub)}.choices{gap:5px;flex-wrap:wrap}.choices button,.tools button{padding:8px 11px;font-size:13px;font-weight:600;border-radius:8px;background:var(--panel2);color:var(--sub);border:1px solid var(--line)}
.choices button[aria-pressed=true],.tools button[aria-pressed=true]{background:#403774;border-color:#8970e4;color:#fff}
.choices span{font-size:11px;margin-left:5px;opacity:.9}.filters{margin:12px 0;display:grid;gap:8px}.filters[hidden]{display:none}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:12px;padding-bottom:16px}
article,dialog{background:var(--panel);border:1px solid var(--line);border-radius:14px;min-width:0}
article{display:flex;flex-direction:column;max-width:650px}article:hover{border-color:#565270}
.card{padding:16px;flex:1;display:flex;flex-direction:column;align-items:stretch}.name{font-size:20px;letter-spacing:-.4px;overflow-wrap:anywhere}
.fmt{color:#d9d7ff;background:#2e2a46;flex-shrink:0;font-weight:600;border-radius:6px;padding:4px 7px;font-size:12px}
code{display:block;font:600 14px/1.5 ui-monospace,Menlo,monospace;letter-spacing:.3px;color:#c7cfda;margin:2px 0 11px;overflow-wrap:anywhere}
.panel{border-block:1px solid var(--line);padding:12px 0}.total{min-width:32%;color:var(--mint);font-size:12px}
.total strong{display:block;font-size:27px;letter-spacing:-.7px;line-height:1.2}.top{flex:1;font-size:13px;line-height:1.85}
.top .row span:last-child{font-variant-numeric:tabular-nums;font-size:12px;font-weight:650}.top .row{gap:4px}
.stock,.past{margin-top:12px;color:var(--sub);font-size:13px}.stock table{color:var(--text);line-height:1.3}.stock th,.stock td{white-space:nowrap;padding:7px 0}
.stock thead th{color:var(--sub);font-weight:500;font-size:12px}.stock tbody th{font-weight:600}
.stock td:last-child{font-weight:700;color:var(--mint)}.stock b{color:var(--text)}
.supplyNote{margin-top:8px;font-size:12px;line-height:1.5}
.offer{margin:10px 0 6px}.offer .row{margin-top:3px;align-items:baseline}
.offer .row span:last-child{font-weight:650;color:var(--mint);text-align:right}
#detail .stock{margin-top:15px;padding:6px 12px 11px;background:var(--panel2);border-radius:10px}
#detail .stock table{font-size:14px}#detail .supplyNote{font-size:13px}
.card .stock table{font-size:12px}.card .stock thead th{font-size:11px}
@media(max-width:410px){#detail .stock{padding:4px 8px 9px}#detail .stock table{font-size:12px}#detail .stock thead th{font-size:11px}}
.past{color:#d3caff}
.foot{border-top:1px solid var(--line);padding:0 16px;font-size:13px;color:var(--sub)}.foot>*{padding:12px 0}
dialog{margin:auto;padding:0;width:min(94vw,565px);max-width:none;max-height:90dvh;overscroll-behavior:contain;color:var(--text);box-shadow:0 25px 100px #0008}
dialog::backdrop{background:#06070ac9}.sticky{position:sticky;top:0;padding:10px 18px;border-bottom:1px solid var(--line);background:var(--panel)}
#close{border-radius:50%;width:34px;height:34px;text-align:center;font-size:23px;background:var(--panel2)}
#detail{padding:16px 19px 24px}#detail .name{font-size:24px}#detail p{margin:7px 0}.stats{background:#202f31;border-radius:10px;padding:13px;margin:14px 0;font-size:12px;color:#c9ded8}.stats b{display:block;color:var(--mint);font-size:19px}.stats small{font-size:12px}
.actions>*{flex:1;text-align:center;background:var(--panel2);font-weight:650;border-radius:9px;padding:11px 0}
.actions button{background:#6848d6;color:white}textarea{display:block;width:100%;height:155px;margin-top:10px}
details{margin:14px 0 0;border-top:1px solid var(--line);padding-top:12px}.refs{font-size:13px;margin-top:10px}.ref{margin:6px 0 13px;font:12px/1.65 ui-monospace,monospace;color:#cad3df;overflow-wrap:anywhere}
table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}td,th{text-align:right;padding:8px 0;border-bottom:1px solid var(--line)}td:first-child,th:first-child{text-align:left}.bar{height:3px;background:#60b994;margin-top:3px;border-radius:4px}
.empty{padding:35px 0;text-align:center;color:var(--sub)}
@container (max-width:510px){.choices button,.tools button{padding:8px;font-size:12px}.choices{gap:4px}.choices span{margin-left:3px}.head p{font-size:11px}.head h2{font-size:21px}.tools{gap:6px}.tools input{padding:11px 9px}.tools input::placeholder{font-size:13px}.tools button{min-height:43px}.card{padding:14px}.name{font-size:19px}}
@container (max-width:350px){#groups{display:grid;grid-template-columns:1fr 1fr}#groups button{text-align:center}}
@media(max-width:400px){.stats b{font-size:16px}.stats{gap:4px;padding:10px}#detail{padding:13px}.total strong{font-size:24px}.top,.stock,table{font-size:12px}.fmt{font-size:11px}}
#results{margin:11px 0;font-size:13px;gap:7px;flex-wrap:wrap}#results #reset{margin-right:5px;padding:6px 0}
#layouts{display:flex;background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:3px;gap:2px}
#layouts button{display:flex;align-items:center;gap:6px;padding:5px 10px;border-radius:6px;font-weight:600;font-size:12px}
#layouts button[aria-pressed=true]{color:#e3dbff;background:#393358}
#layouts svg{width:14px;height:14px;stroke:currentColor;fill:none;stroke-width:1.45}
.scroll{overflow:auto;max-height:max(340px,72dvh);border:1px solid var(--line);border-radius:12px;background:var(--panel);scroll-padding-top:48px}
.scroll:focus-visible{outline:2px solid var(--soft);outline-offset:2px}
.batches{border-collapse:separate;border-spacing:0;line-height:1.3}
.batches td,.batches th{text-align:left;padding:9px 12px;vertical-align:middle;white-space:nowrap}
.batches thead th{position:sticky;top:0;z-index:2;background:var(--panel2);font-size:12px;color:var(--sub);font-weight:600;height:48px}
.batches thead button{display:inline-flex;gap:5px;align-items:center;min-height:35px;margin:-5px 0}
.batches thead button>span:last-child{opacity:.6}
.batches thead th[aria-sort]{color:var(--soft)}.batches thead th[aria-sort] span{opacity:1}
.batches .product{position:sticky;left:0;z-index:1;background:var(--panel);padding-left:16px}
.batches thead .product{z-index:3;background:var(--panel2)}
.batches tbody tr{cursor:pointer}.batches tbody tr:last-child>*{border-bottom:0}
.batches tbody tr:is(:hover,:focus-within)>*{background:#222537}
.batches tbody tr:is(:hover,:focus-within) strong{color:var(--soft)}
.batches strong{font-size:14px;letter-spacing:-.2px}
.batches small{display:block;color:var(--sub);font-size:12px;font-weight:400;margin-top:2px}
.batches thead small{font-size:11px;margin:0}.batches thead .num button{text-align:right}
.batches code{font-size:12px;letter-spacing:0;margin:0}.batches .product code{display:none}
.batches .num{text-align:right}.batches .amount{color:var(--mint);font-weight:700;font-size:16px}
.batches .notice{color:#ffca86}.batches .archive{color:#d3caff}
.batches .report{text-align:center;padding-right:16px}.batches a{display:inline-block;padding:8px 0}
.batches .reason{white-space:normal;min-width:200px;max-width:520px}
@container (max-width:1240px){.batches td,.batches th{padding-inline:8px}.batches .product{padding-left:12px}.batches .report{padding-right:12px}}
@container (max-width:1060px){
  .batches .batch,.batches .wide{display:none}.batches .product code{display:block;color:#d5cefb;margin-top:2px;font-size:11px}
  .batches .product{box-shadow:1px 0 var(--line)}.scroll{scroll-padding-left:160px}
  .batches tbody .product{white-space:normal}.batches .product button{width:135px}
}
@container (max-width:550px){
  #results{font-size:12px}#results .row{gap:4px}#layouts button{padding:6px 8px;gap:4px}
  .batches td,.batches th{padding:8px 7px}.batches .product{padding-left:10px}
  .batches .product button{width:114px}.batches .product small{font-size:11px}
  .scroll{scroll-padding-left:135px}.batches .amount{font-size:15px}
}
@container (max-width:370px){#layouts svg{display:none}#layouts button{padding:6px}#results #reset{margin-right:3px}.batches .product button{width:101px}}
.statusText,.statusText small{display:block}.statusText small{color:var(--sub);font-size:12px;margin-top:3px;line-height:1.45}
.statusText .firstDate{color:#cbc2f8}.statusText .narrowDate{display:none}
.batches .seen{font-variant-numeric:tabular-nums}
@container(max-width:790px){.batches .seen{display:none}.statusText .narrowDate{display:block}}
#ranges{font-size:12px;margin:-2px 0 12px}
#unavailable:not(:empty){margin-top:14px;border:1px solid #363f50;border-radius:12px;padding:14px 16px;background:var(--panel)}
.help strong{font-size:14px}.help p{margin-top:4px;line-height:1.55}
#unavailable .choices{margin-top:12px;gap:7px}
#unavailable button{padding:6px 10px;font-size:12px;border-radius:7px}
#unavailable button span{background:#ffffff12;padding:1px 5px;border-radius:5px;font-size:12px}
#detail .help{margin:14px 0;background:var(--panel2);border-radius:10px;padding:12px}
#detail .help p{margin:4px 0 0}
.batches .reason{line-height:1.45}.batches .reasonTitle{white-space:normal}
@container (max-width:500px){
  #groups{display:grid;grid-template-columns:1fr 1fr}#groups button{text-align:center}
  #groups button[data-val=all]{grid-column:1/-1}
  #unavailable:not(:empty){padding:12px}.help p{font-size:12px}.help strong{font-size:13px}
  #unavailable .choices{gap:5px}#unavailable button{padding:6px 7px}
  .batches .reason{min-width:clamp(144px,54cqw,210px)}.batches .reasonTitle{max-width:170px}
}
`;

function choices(field,options,active){
  return options.map(([key,label,count])=>`<button data-field="${field}" data-val="${esc(key)}" aria-pressed="${key===active}">${esc(label)}${count==null?'':'<span>'+count+'</span>'}</button>`).join('');
}
function render(root,client,signal){
  root.innerHTML=`<style>${css}</style>
    <div class="row head"><div><h2>Testing &amp; Terps</h2><p id="stamp"></p>
      <details><summary>How updates work</summary>
        <p>Inventory imports run hourly from 4:52 AM to 5:52 PM Pacific. Overnight, you’ll see the last inventory snapshot. We check for new lab reports every 30 minutes.</p>
        <p>This page checks for published updates every minute while visible. Refresh checks now without starting a new import.</p>
      </details></div><button id="refresh" title="Check for published updates">Refresh</button></div>
    <div class="warning" role="alert" id="message"></div>
    <div class="tools"><input type="search" placeholder="Strain, batch, Metrc tag or terpene" aria-label="Search all batches" autocomplete="off" id="query">
      <button id="filter" aria-expanded="false">Filters</button></div>
    <div class="choices" id="groups"></div><div class="filters" id="options" hidden></div>
    <div id="unavailable"></div>
    <div class="row muted" id="results">
      <span role="status" id="count">Loading batches…</span>
      <div class="row"><button id="reset">Reset</button>
        <div id="layouts" role="group" aria-label="Results layout">
          <button data-layout="table"><svg aria-hidden="true" viewBox="0 0 16 16"><rect x="1" y="2" width="14" height="12" rx="1.5"/><path d="M1 6h14M1 10h14M6 2v12"/></svg>Table</button>
          <button data-layout="cards"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M2 2h4.5v4.5H2zM9.5 2H14v4.5H9.5zM2 9.5h4.5V14H2zM9.5 9.5H14V14H9.5z"/></svg>Cards</button>
        </div>
      </div>
    </div>
    <p id="ranges" hidden>Distru reserves some orders by product before picking a batch. For a specific batch, use the lower number. Open a row for the total across batches.</p>
    <div class="grid" id="list"></div>
    <dialog aria-labelledby="title" id="modal"><div class="row sticky"><strong id="title">Batch details</strong><button id="close" aria-label="Close">×</button></div><div id="detail"></div></dialog>`;
  const $=id=>root.getElementById(id);
  const initial={group:'Retail',place:'',format:'',sort:'az',reverse:false,reason:''};
  const pref='wtProductTestLayout';
  let layout='table';
  try{if(localStorage.getItem(pref)==='cards')layout='cards'}catch{}
  function markLayout(){
    for(const b of $('layouts').children)b.setAttribute('aria-pressed',String(b.dataset.layout===layout));
  }
  markLayout();
  let state={...initial}, rows=[], revision=null, busy=false, lastCheck=0, expired=false, inventory;
  function draw(preserve=false){
    if(!inventory)return;
    if(expired && ['available','dAvailable'].includes(state.place))state.place='';
    const term=$('query').value.trim();
    const list=rows.filter(r=>{
      if(!matches(r.index,term) || (state.format && state.format!==r.fmt)) return false;
      if(state.place==='available') return !expired && r.n?.avail>0;
      if(state.place==='dAvailable') return !expired && balance(r,'distru')?.low>0;
      if(!state.place) return true;
      if(r.past) return r.history.some(v=>v.src===state.place);
      return state.place==='nabis' ? !!(r.n||r.q) : !!(r.d.length||r.hold.length);
    });
    const tabs=term?labels:groups;
    if(!term && state.group==='all')state.group='Retail';
    $('groups').innerHTML=choices('group',Object.entries(tabs).map(([g,title])=>[g,title,
      g==='all'?list.length:list.filter(r=>r.group===g).length]),state.group);
    if((state.sort==='seen' && state.group!=='Review') || (state.sort==='last' && state.group!=='History') ||
       ((expired || state.group==='History') && ['nabis','distru'].includes(state.sort)) ||
       (state.group==='Review' && ['hi','thc','new'].includes(state.sort))){
      state.sort='az';state.reverse=false;
    }
    const review=state.group==='Review';
    const filters=[
      ['place',[['','All sources'],['nabis','Nabis'],['available','Nabis available'],['distru','Distru'],['dAvailable','Distru available']]
        .filter(([key])=>!expired || !['available','dAvailable'].includes(key))],
      ['format',[['','All formats'],...Array.from(new Set(rows.map(r=>r.fmt))).sort().map(k=>[k,aliases[k]||k])]],
      ['sort',review?[['az','Name A–Z'],['batch','Batch'],['seen','Oldest first']]:[['az','Name A–Z'],['hi','Most terps'],['new','Latest COA']]]];
    $('options').innerHTML=filters.map(([k,options])=>`<div class="choices">${choices(k,options,k==='sort' && state.reverse?null:state[k])}</div>`).join('');
    const n=filters.filter(([key])=>state[key]!==initial[key] || (key==='sort' && state.reverse)).length;
    $('filter').textContent='Filters'+(n?' ('+n+')':'');
    const groupRows=list.filter(r=>state.group==='all'||state.group===r.group);
    if(!review || (state.reason && !groupRows.some(r=>reasonKey(r)===state.reason)))state.reason='';
    $('unavailable').innerHTML=review?reviewHelp+reasonChoices(groupRows,state.reason):'';
    const selected=state.reason?groupRows.filter(r=>reasonKey(r)===state.reason):groupRows;
    selected.sort((a,b)=>compareBatches(a,b,state.sort,state.reverse,expired,review));
    const caption=review?reasonLabels[state.reason]:labels[state.group];
    $('count').textContent=selected.length+' '+(selected.length===1?'batch':'batches')+(caption?' · '+caption:'');
    $('ranges').hidden=expired || layout!=='table' || !selected.some(r=>r.allocation && r.allocation.low!==r.allocation.high);
    const previous=preserve && $('list').querySelector('.scroll');
    const left=previous?.scrollLeft,top=previous?.scrollTop;
    $('list').classList.toggle('grid',layout==='cards');
    $('list').innerHTML=!selected.length?'<div class="empty">No matching batches in this view.</div>':
      layout==='cards'?selected.map(r=>card(r,expired)).join(''):batchTable(selected,state,expired);
    if(previous)$('list').querySelector('.scroll')?.scrollTo(left,top);
  }
  function open(r){
    $('title').textContent=r.group==='Review'?groups.Review:r.past?'Historical batch':'Batch details';
    $('detail').innerHTML=details(r,expired);
    if(r.lab && r.group!=='Review') $('copy').onclick=async()=>{
      const text=summary(r),host=$('copyText');
      try{ await navigator.clipboard.writeText(text); host.textContent='Results copied'; }
      catch{const box=document.createElement('textarea');box.readOnly=true;box.value=text;host.replaceChildren(box);box.select()}
    };
    $('modal').showModal();$('modal').scrollTop=0;
  }
  function close(){
    $('modal').close();$('detail').replaceChildren();
  }
  function clear(){
    close();rows=[];inventory=null;revision=null;$('list').replaceChildren();$('stamp').textContent='';
    $('ranges').hidden=true; $('unavailable').replaceChildren();$('groups').replaceChildren();$('options').replaceChildren();$('count').textContent='';
  }
  async function refresh(quiet=false){
    if(signal.aborted || busy)return;
    busy=true;
    if(!quiet){$('refresh').disabled=true;$('refresh').textContent='Loading…'}
    const abort=new AbortController(),stop=()=>abort.abort(),timeout=setTimeout(stop,20000);
    signal.addEventListener('abort',stop,{once:true});
    try{
      const {data,error}=await client.rpc('product_tests_read',{p_revision:revision}).abortSignal(abort.signal);
      if(signal.aborted)return;
      if(error || !data?.revision) throw error||Error('No data');
      const changed=data.revision!==revision;
      if(changed){
        if(!Array.isArray(data.catalog?.rows))throw Error('Invalid data');
        const batchRows=data.catalog.rows.map((r,i)=>({...r,i,index:searchIndex(r)}));
        close();rows=batchRows;inventory=data.catalog;revision=data.revision;
      }
      lastCheck=Date.now();
      const {expired:overdue,overnight,late}=inventoryStatus(inventory,data.synced,lastCheck);
      const redraw=changed || overdue!==expired;
      if(overdue!==expired)close();
      expired=overdue;
      $('message').textContent=expired?`Update overdue (${late.join(', ')}). The batches shown are from the last snapshot. Stock counts are hidden until updates resume.`:'';
      const stamps=[['Distru',inventory.distru],['Nabis',inventory.nabis],['Last sync',data.synced]];
      $('stamp').innerHTML=stamps.map(([label,date])=>`<span><b>${label}</b> ${stamp(date)} PT</span>`).join('')+
        (overnight && !expired?'<span>Overnight snapshot · Hourly imports resume at 4:52 AM PT</span>':'');
      if(redraw)draw(true);
    }catch(e){
      if(signal.aborted)return;
      clear();$('message').textContent=e?.code==='42501'?'California access required.':'Could not load testing results. Check your connection and refresh.';
    }finally{
      signal.removeEventListener('abort',stop);clearTimeout(timeout);busy=false;
      if(!signal.aborted){$('refresh').disabled=false;$('refresh').textContent='Refresh'}
    }
  }
  $('query').oninput=()=>{
    state.group=$('query').value.trim()?'all':'Retail';
    draw();
  };
  $('reset').onclick=()=>{state={...initial};$('query').value='';draw()};
  $('filter').onclick=()=>{$('options').hidden=!$('options').hidden;$('filter').setAttribute('aria-expanded',String(!$('options').hidden))};
  root.addEventListener('click',event=>{
    if(event.target.closest('a'))return;
    const b=event.target.closest('button');
    if(b?.dataset.layout){
      if(layout===b.dataset.layout)return;
      layout=b.dataset.layout;
      try{localStorage.setItem(pref,layout)}catch{}
      markLayout();draw();return;
    }
    if(b?.dataset.field){
      if(b.dataset.field==='sort')state.reverse=false;
      state[b.dataset.field]=b.dataset.val;draw();
      if(b.dataset.field==='reason')$('unavailable').querySelector('[aria-pressed=true]')?.focus({preventScroll:true});
      return;
    }
    if(b?.dataset.sort){
      state.reverse=state.sort===b.dataset.sort && !state.reverse;
      state.sort=b.dataset.sort;
      const left=b.closest('.scroll').scrollLeft;
      draw();
      $('list').querySelector('.scroll').scrollLeft=left;
      $('list').querySelector('[aria-sort] button').focus({preventScroll:true});
      return;
    }
    const index=b?.dataset.open ?? event.target.closest('tr[data-index]')?.dataset.index;
    if(index!=null && (b || !window.getSelection()?.toString()))open(rows[Number(index)]);
  },{signal});
  $('close').onclick=close;
  $('refresh').onclick=()=>refresh();
  const check=()=>{if(!document.hidden && Date.now()-lastCheck>15000)refresh(true)};
  const timer=setInterval(()=>{if(!document.hidden)refresh(true)},60000);
  document.addEventListener('visibilitychange',check,{signal});
  window.addEventListener('pageshow',check,{signal});
  window.addEventListener('focus',check,{signal});
  window.addEventListener('online',check,{signal});
  let owner=null;
  const auth=client.auth.onAuthStateChange((event,session)=>{
    const id=session?.user?.id;
    if(event==='SIGNED_OUT' || (owner && owner!==id)) {
      root.host.controller.abort();
      root.textContent='Session changed. Reopen Testing & Terps.';
    } else if(id) owner=id;
  });
  function stopView(){clearInterval(timer);auth.data.subscription.unsubscribe()}
  signal.addEventListener('abort',()=>{stopView();clear()},{once:true});
  refresh();
}
export function mount(host,client){
  if(!host.isConnected)return;
  if(!customElements.get('wt-product-tests')){
    customElements.define('wt-product-tests',class extends HTMLElement{
      disconnectedCallback(){this.controller?.abort()}
    });
  }
  const view=document.createElement('wt-product-tests');
  view.controller=new AbortController();
  host.replaceChildren(view);
  render(view.attachShadow({mode:'open'}),client,view.controller.signal);
}
