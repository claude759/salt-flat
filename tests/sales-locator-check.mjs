// Run with node tests/sales-locator-check.mjs. Synthetic inputs only, no network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const html=readFileSync(new URL('../ar-reports.html',import.meta.url),'utf8');
const script=html.match(/<script>([\s\S]*)<\/script>/)[1];
new vm.Script(script);
for(const id of ['rep-locator','loc-status','loc-address','loc-filter','loc-refresh','loc-export','cust-locator'])
  assert.equal(html.split('id="'+id+'"').length,2,id);
const source=script.slice(script.indexOf('const locLabels='),script.indexOf('async function locRefresh('));
const tier=script.match(/const tierNorm=.*?;\n/)[0];
const q={};
let read=0, cursor='', selected='', access=true;
const stub={select:()=>stub,eq:(key,value)=>{assert.equal(key,'state');selected=value;return stub;},
  order:()=>stub,limit:()=>stub,gt:(key,value)=>{assert.equal(key,'customer_key');cursor=value;return stub;},
  abortSignal:async()=>({data:!read++?Array.from({length:500},(_,i)=>({customer_key:'x'+String(i).padStart(3,'0')})):[{customer_key:'y'}]})};
const {locEntry,locCSV,locLoad}=vm.runInNewContext(tier+source+'\n;({locEntry,locCSV,locLoad})',{
  AUTH_USER:{},stateAllowed:()=>access,sbAuth:()=>({from:t=>{assert.equal(t,'sales_locator');return stub;}}),AbortSignal
});
const c={name:'Store [Billing LLC]',address:'100 Processing Ln, Detroit, MI 48201',addrNote:'Processor address',net:456,legal:'Example LLC'};
const review={store_name:'Public Store',locator_address:'4 Main St, Flint, MI 48507',retail_license:'AU-R-000010',review_note:'Private',status:'include'};
const row=(edit={},customer=c)=>locEntry('MI',customer,new Map([['store',{...review,...edit}]]));
const pending=locEntry('MI',c,new Map());
assert.equal(pending.status,'review');
assert.equal(pending.record.locator_address,'');
const all=[pending,row(),row({status:'review'}),row({status:'exclude'}),row({retail_license:'AU-P-000010'}),
 row({locator_address:'4 Main St, Albany, NY 12203'}),row({locator_address:''}),row({store_name:'=1+1'}),
 row({retail_license:'C11-1234567-LIC'}),row({retail_license:'C9-0000000-LIC'}),row({},{...c,license:'AU-R-000011'})];
assert.equal(JSON.stringify(locCSV('MI',all)),JSON.stringify([['State','Business','Address','License'],
  ['MI','Public Store','4 Main St, Flint, MI 48507','AU-R-000010']]));
assert.equal(locCSV('NY',all).length,1);
assert.equal((await locLoad('MI')).size,501);
assert.equal(selected,'MI');assert.equal(cursor,'x499');
access=false;
await assert.rejects(locLoad('MI'));
assert.equal(read,2);
console.log('Store Locator checks passed for eligibility, public-only CSV, state access and paging.');
