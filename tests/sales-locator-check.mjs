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
let columns='';
const stub={select:c=>{columns=c;return stub;},eq:(key,value)=>{assert.equal(key,'state');selected=value;return stub;},
  order:()=>stub,limit:()=>stub,gt:(key,value)=>{assert.equal(key,'customer_key');cursor=value;return stub;},
  abortSignal:async()=>({data:!read++?Array.from({length:500},(_,i)=>({customer_key:'x'+String(i).padStart(3,'0')})):[{customer_key:'y'}]})};
const {locEntry,locEntries,locCSV,locLoad}=vm.runInNewContext(tier+source+'\n;({locEntry,locEntries,locCSV,locLoad})',{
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
assert.ok(columns.split(',').includes('account_key'));
access=false;
await assert.rejects(locLoad('MI'));
assert.equal(read,2);
// A chain that buys on one account lists each of its stores, once
const store=(n,edit={})=>({...review,store_name:'Big Chain '+n,locator_address:n.length+' Main St, '+n+', MI 48507',retail_license:'AU-R-0000'+(20+n.length),account_key:'big chain',...edit});
const chain={name:'Big Chain',address:'9 Plant Rd, Warren, MI 48089',addrNote:'Processor address',license:''}, other={...c,license:''};
const saved=new Map([['big chain',{...review,status:'exclude',store_name:'Big Chain',locator_address:'',retail_license:'',account_key:''}],
  ['big chain flint',store('Flint')],['big chain lansing',store('Lansing')],['big chain troy',store('Troy',{status:'review'})],['store',{...review,account_key:''}]]);
const list=(customers,records=saved)=>locEntries('MI',customers,records);
const brief=rows=>rows.map(r=>[r.customer.name,r.key,r.status,r.stores].join('|')).join('; ');
assert.equal(brief(list([chain,other])),'Big Chain|big chain flint|include|3; Big Chain|big chain lansing|include|3; Big Chain|big chain troy|review|3; Store [Billing LLC]|store|include|1');
assert.equal(JSON.stringify(locCSV('MI',list([chain])).slice(1).map(r=>r[1])),JSON.stringify(['Big Chain Flint','Big Chain Lansing']));
// a store that also buys under its own name is listed once, on its own row
assert.equal(brief(list([{...chain,name:'Big Chain Lansing',license:'AU-R-000027'},chain])),'Big Chain Lansing|big chain lansing|include|1; Big Chain|big chain flint|include|3; Big Chain|big chain troy|review|3');
// the account's own row can be one of the stores; one not reviewed yet still asks for review
const lead=new Map(saved);lead.set('big chain',{...review,store_name:'Big Chain Adrian',account_key:''});
assert.equal(brief(list([chain],lead).slice(0,2)),'Big Chain|big chain|include|4; Big Chain|big chain flint|include|4');
lead.delete('big chain');assert.equal(list([chain],lead)[0].status,'review');
// the account's license belongs to one store at most, so it never holds back the others; a one-store account is still checked
assert.equal(list([{...chain,license:'AU-R-000099'}])[0].status,'include');
assert.equal(list([{...c,license:'AU-R-000011'}])[0].status,'review');
// stores whose account had no sales in the period stay off the list
assert.equal(brief(list([other])),'Store [Billing LLC]|store|include|1');
console.log('Store Locator checks passed for eligibility, chain stores, public-only CSV, state access and paging.');
