// Every dropdown in the sales app is typable, and typing only ever saves a value from its list. Fails on a plain <select>.
// Run with node tests/sales-pickers-check.mjs. Real browser (Playwright from ~/ar-automation), sample data, no network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8');
const html=read('ar-reports.html');

// The page puts a typing box on every <select> it holds, now or later. Two kinds it cannot reach: a list box
// (multiple, or more than one row) and one inside a shadow root, which is where the page mounts its modules.
for(const [tag] of html.matchAll(/<select\b[^>]*>/g)) assert.ok(!/\s(multiple|size)\b/i.test(tag.replace(/"[^"]*"/g,'')),'not a typable dropdown: '+tag);
assert.ok(!/attachShadow/.test(html),'ar-reports.html draws in a shadow root: check it for dropdowns here');
const modules=[...html.matchAll(/import\('\.\/([\w.-]+)/g)].map(m=>m[1]);
assert.ok(modules.length,'the Testing & Terps module is no longer found');
for(const f of modules) assert.ok(!/<select\b|createElement\(['"`]select/i.test(read(f)),f+' has a plain <select>: use a typable box');

const {chromium}=await import(homedir()+'/ar-automation/node_modules/playwright/index.mjs');
const browser=await chromium.launch();
async function pass(size,phone){
  const ctx=await browser.newContext({viewport:size,isMobile:phone,hasTouch:phone});
  await ctx.addInitScript(()=>localStorage.setItem('salesAppAgent','1'));
  const page=await ctx.newPage(), errors=[]; page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(e.message)); page.on('dialog',d=>{ errors.push('dialog: '+d.message()); d.dismiss(); });
  await page.route('**/*',r=>r.request().url()==='http://sales.test/'?r.fulfill({body:html,contentType:'text/html; charset=utf-8'}):r.abort());
  await page.goto('http://sales.test/');
  const out=await page.evaluate(async()=>{
    const bad=[], seen=new Set(), tick=()=>new Promise(r=>setTimeout(r));
    window.SAVED=[]; adminSet=(...a)=>SAVED.push(a); setReminder=(...a)=>SAVED.push(a);   // nothing is written
    AUTH_USER={email:ADMIN_EMAILS[0]}; AUTH_STATES=['CA','NY','MI'];
    const day=864e5, row={key:'shop',name:'Shop',dba:'Shop',aliasNames:[],aliasKeys:[],active:true,out:5,over:0,rep:'',email:'',cc:'',source:'Nabis',missing:[]};
    const type=(b,t)=>{ b.focus(); b.value=t; b.dispatchEvent(new Event('input',{bubbles:true})); b.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})); };
    for(const state of ['CA','NY','MI']){
      setAppState(state);
      // the ones drawn by code, and one no page has yet
      ACCESS_TABLE=new Map([['someone','CA']]); renderAdmin();
      if(state==='CA'){ emailsDataC=()=>[{...row}]; EM_EDIT=true; emPage='accounts'; renderEmails(); }
      if(state==='NY'){ NY_EVENTS=[90,40,5].map((n,i)=>({c:'Shop',ref:'LL'+i,d:Date.now()-n*day,amt:100})); renderNyMonth(); }
      document.querySelector('#late')?.remove(); document.body.insertAdjacentHTML('beforeend','<p id="late"><select id="drawn-later"><option>One</option><option>Two</option></select></p>');
      for(let i=0, s; await tick(), s=document.querySelectorAll('select')[i]; i++){   // asked for again each time: a pick can redraw the rest
        const name=s.id||s.className.split(' ')[0]||Object.keys(s.dataset)[0], b=s.previousElementSibling, at=state+' '+name; seen.add(name);
        if(!b||!b.matches('.pk>input.pk-in[type=text]')||getComputedStyle(s).opacity!=='0'){ bad.push(at+' is a plain dropdown'); continue; }
        const text=i=>s.options[i]?s.options[i].text:'', was=s.selectedIndex, ev=[]; ['input','change'].forEach(n=>s.addEventListener(n,()=>ev.push(n)));
        if(s.classList.contains('hidden')&&getComputedStyle(b.parentElement).display!=='none') bad.push(at+' is hidden, but its box is not');
        if(b.value!==text(was)) bad.push(`${at} shows "${b.value}" but holds "${text(was)}"`);
        type(b,'zzqx'); if(s.selectedIndex!==was||b.value!==text(was)||ev.length) bad.push(at+' took text that is not in its list');
        const to=[...s.options].findIndex((o,i)=>i!==was&&[...s.options].filter(x=>x.text.toLowerCase()===o.text.toLowerCase()).length===1); if(to<0) continue;
        const want=text(to); type(b,want.toUpperCase());
        if(ev.join()!=='input,change') bad.push(`${at}: a pick fired "${ev}", not one input and one change`);
        if(s.isConnected&&(s.selectedIndex!==to||b.value!==want)) bad.push(`${at}: typed "${want}", holds "${text(s.selectedIndex)}"`);
        if(!s.isConnected) continue; ev.length=0; s.selectedIndex=was; if(b.value!==text(was)||ev.length) bad.push(at+' does not follow a value set by code');
      }
    }
    setAppState('CA'); return {bad,seen:[...seen]};
  });
  assert.deepEqual(out.bad,[]);
  for(const n of ['em-rep','admSet','adm-states','nymonth-sel','drawn-later']) assert.ok(out.seen.includes(n),n+' was not drawn, so it was not checked');

  // By hand: part of a label narrows the list, a click takes it, and the page follows
  const press=l=>phone?l.tap():l.click(), box=id=>page.locator(`.pk:has(>#${id})>.pk-in`), held=id=>page.evaluate(i=>document.getElementById(i).value,id);
  await page.evaluate(()=>{ activateTab('sku',true); document.querySelector('#reports').classList.remove('hidden'); });   // hidden until data loads
  await press(box('sku-preset')); await page.keyboard.type('year to'); assert.equal(await page.locator('#pk-list .opt').count(),1);
  await press(page.locator('#pk-list .opt')); assert.equal(await held('sku-preset'),'ytd'); assert.match(await page.inputValue('#sku-start'),/-01-01$/);
  // Two matches name no choice: the old one goes back
  await press(box('sku-preset')); await page.keyboard.type('last'); await page.keyboard.press('Enter');
  assert.equal(await held('sku-preset'),'ytd'); assert.equal(await box('sku-preset').inputValue(),'Year to date');
  // Straight from typing to Save: the form gets the new choice, and is not sent when the text was refused
  await page.evaluate(()=>{ SAVED=[]; activateTab('reports',true); setRepMode('locator'); document.querySelector('#loc-form').onsubmit=e=>{ e.preventDefault(); SAVED.push(document.querySelector('#loc-status').value); }; document.querySelector('#loc-dialog').showModal(); });
  await press(box('loc-status')); await page.keyboard.type('excl'); await press(page.locator('#loc-save')); assert.deepEqual(await page.evaluate(()=>SAVED),['exclude']);
  await press(box('loc-status')); await page.keyboard.type('zz'); await press(page.locator('#loc-save')); assert.deepEqual(await page.evaluate(()=>SAVED),['exclude']); assert.equal(await box('loc-status').inputValue(),'Excluded');
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Escape'); assert.ok(await page.locator('#loc-dialog').isVisible(),'Escape closed the dialog, not just the list');
  assert.deepEqual(errors,[]); await ctx.close(); return out.seen.length-1;
}
try{ const [n]=await Promise.all([pass({width:1440,height:900},false),pass({width:390,height:844},true)]);
  console.log(`Typable picker checks passed: ${n} dropdowns in California, New York and Michigan, desktop and phone width.`); }
finally{ await browser.close(); }
