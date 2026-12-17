import {test} from 'node:test';
import assert from 'node:assert/strict';
import {searchIndex,matches,summary,batchTable,compareBatches,reasonChoices,stock,inventoryStatus} from '../product-testing.mjs';
const row={name:'Example',fmt:'3.5g Jar',b:'ABC-123',group:'History',past:true,history:[{path:['TAG000123','TAG000001']}],
  hold:[],d:[],lab:{file:'not-for-copy',date:'2026-01-01',thc:19.1,total:1.234,items:[['β-Pinene','0.6'],['Linalool','0.4'],['α-Ocimene','<LOQ'],['Camphene','ND']]}};
test('shelf lookup finds prior tags, printed batches and quantified terpenes',()=>{
  const index=searchIndex(row);
  for(const query of ['tag000123','ABC123','abc-123','Example 3.5g','beta-pinene','β-Pinene','pinene','linalool'])assert.ok(matches(index,query),query);
  for(const query of ['ABC-124','camphene','ocimene','7g'])assert.ok(!matches(index,query),query);
});
test('copy carries product, format, batch, measured values and historical status only',()=>{
  const text=summary(row);
  assert.match(text,/Example.*3.5g Jar.*ABC-123/);
  assert.match(text,/1.23%/);assert.match(text,/0.600%/);assert.match(text,/Historical/);
  assert.doesNotMatch(text,/not-for-copy|TAG|Camphene|Ocimene/);
  assert.equal(summary({...row,group:'Review'}),'');
});

const active={...row,group:'Retail',past:false,i:0,n:{avail:0,qty:5},d:[{qty:3}],res:1,skuActive:3,allocation:{low:2,high:2,batches:1,unassigned:1},history:[]};
const prior={...row,i:1,last:'2026-01-15'};
const view={group:'Retail',sort:'az',reverse:false};
test('each batch has its own row, measured values, stock and report',()=>{
  const other={...active,i:2,b:'ABC-456',lab:{...active.lab,file:'other',total:2.4}};
  const html=batchTable([active,other],view,false);
  assert.equal(html.match(/<tr data-index=/g).length,2);
  const [first,second]=html.split('<tr data-index=').slice(1);
  assert.match(first,/data-open="0".*ABC-123/s);
  assert.match(first,/1\.23%.*β-Pinene.*0\.600%.*19\.10%/s);
  assert.match(first,/<b>0<\/b>.*5 on hand.*<b>2<\/b>.*3 on hand.*not-for-copy\/view/s);
  assert.doesNotMatch(first,/ABC-456|Camphene|Ocimene|other\/view/);
  assert.match(second,/data-open="2".*ABC-456.*2\.40%.*other\/view/s);
});
test('shelf lookup identifies history, while overdue stock and unverified lab results stay hidden',()=>{
  const historical=batchTable([prior],{...view,group:'History'},false);
  assert.match(historical,/Last in stock.*COA date.*Jan 15, 2026.*Jan 1, 2026/s);
  assert.doesNotMatch(historical,/Nabis|Distru/);
  const mixed=batchTable([active,prior],{...view,group:'all'},true);
  assert.match(mixed,/Update overdue.*Last stocked Jan 15, 2026/s);
  assert.doesNotMatch(mixed,/5 on hand|3 on hand/);
  const review=batchTable([{...active,group:'Review',name:'<brand>',note:'Check & verify'}],{...view,group:'Review'},false);
  assert.match(review,/&lt;brand&gt;.*Check &amp; verify/s);
  assert.doesNotMatch(review,/drive\.google|<brand>|1\.23%|19\.10%/);
});
test('sorting distinguishes missing stock from zero and sorts by batch or result',()=>{
  const other={...active,i:2,b:'ABC-2',n:{avail:8,qty:9},lab:{...active.lab,total:'3.4',thc:12}};
  const order=(key,reverse=false,expired=false)=>[prior,other,active].sort((a,b)=>compareBatches(a,b,key,reverse,expired)).map(r=>r.i);
  assert.deepEqual(order('nabis'),[2,0,1]);
  assert.deepEqual(order('nabis',true),[0,2,1]);
  assert.deepEqual(order('nabis',false,true),order('az'));
  assert.deepEqual(order('batch'),[2,0,1]);
  assert.deepEqual(order('hi'),[2,0,1]);
  assert.deepEqual(order('thc'),[0,1,2]);
  assert.match(batchTable([active],{...view,sort:'hi'},false),/aria-sort="descending">\s*<button data-sort="hi"/);
});

const unavailable={...active,group:'Review',n:null,d:[],lab:null,hold:[{qty:6}],reason:'untested'};
test('unavailable batches explain their status without inferring test outcomes',()=>{
  const review={...view,group:'Review'};
  const rows=[unavailable,{...unavailable,reason:'license'},{...unavailable,reason:'quarantine'}];
  const html=batchTable(rows,review,false);
  assert.match(html,/Why results are unavailable.*Not tested.*distribution license.*Nabis has this batch in quarantine/s);
  assert.doesNotMatch(html,/Results withheld|Review required|failed|drive\.google/);
  const old=batchTable([{...unavailable,reason:null,note:'Testing or quarantined. Results withheld.'}],view,false);
  assert.match(old,/on hold for testing or quarantine/);
  assert.doesNotMatch(old,/Not tested/);
  const missing=batchTable([{...unavailable,reason:'verification',note:'Receiving package unverified. Results withheld.'}],review,false);
  assert.match(missing,/verify which package Nabis received/);
  assert.doesNotMatch(missing,/license/);
});
test('reason counts follow the visible batch set and sorting uses the displayed held units',()=>{
  const more={...unavailable,hold:[{qty:4},{qty:5}]};
  const choices=reasonChoices([unavailable,more,{...unavailable,reason:'license'}],'license');
  assert.match(choices,/All reasons<span>3.*Not tested<span>2.*aria-pressed="true">License mismatch<span>1/s);
  assert.doesNotMatch(choices,/Quarantined/);
  assert.equal(reasonChoices([unavailable],''),'');
  assert.ok(compareBatches(more,unavailable,'distru',false,false,true)<0);
  assert.equal(compareBatches(more,unavailable,'distru'),0);
  assert.equal(compareBatches(more,unavailable,'distru',false,true,true),0);
});

test('batch inventory aligns both sources and shows ranges for unassigned orders',()=>{
  const split={...active,n:{qty:42,avail:29},d:[{qty:11},{qty:4}],res:9,skuActive:20,
    allocation:{low:6,high:11,batches:3,unassigned:9}};
  const html=stock(split,true,false);
  assert.match(html,/On hand.*Reserved.*Available/s);
  assert.match(html,/Nabis<\/th><td>42<\/td><td>13<\/td><td>29<\/td>/);
  assert.match(html,/Distru<\/th><td>15<\/td><td>4–9<\/td><td>6–11<\/td>/);
  assert.match(html,/This batch only.*At least 6 jars.*Any of the 3 batches.*11 jars total.*20 jars across all 3 batches.*9 are reserved in total.*4 to 9 could come from this batch/s);
  assert.doesNotMatch(html,/confirm which|SKU/i);
  assert.match(stock(split,false,false),/6–11/);
  assert.match(batchTable([split],view,false),/29<\/b>.*42 on hand.*6–11<\/b>.*15 on hand/s);
  assert.ok(compareBatches(split,{...active,d:[{qty:7}],allocation:{low:7,high:7}},'distru')>0);
});
test('reservation explanations use the batch bounds and appear only for ranges',()=>{
  const split={...active,n:null,res:2,skuActive:7,allocation:{low:1,high:3,batches:2,unassigned:2}};
  for(const detail of [true,false]){
    assert.match(stock(split,detail,false),/This batch only.*At least 1 jar<.*5 jars total.*2 are reserved in total.*0 to 2 could come from this batch/s);
    assert.doesNotMatch(stock(active,detail,false),/This batch only|reserved in total/);
    assert.doesNotMatch(stock(split,detail,true),/This batch only|reserved in total/);
  }
  const small={...split,fmt:'1g Pre-roll',res:5,allocation:{low:0,high:1,batches:2,unassigned:1}};
  const html=stock(small,true,false);
  assert.match(html,/None guaranteed.*2 units total.*5 are reserved in total.*1 unit still needs a batch.*2 to 3 could come from this batch/s);
  assert.doesNotMatch(html,/At least|jars/);
  const single={...split,res:1,allocation:{low:2,high:3,batches:2,unassigned:1}};
  assert.match(stock(single,true,false),/1 is reserved in total.*0 to 1 could come/s);
});
test('a recent sync cannot disguise a missed inventory import, and vice versa',()=>{
  const time=hm=>'2026-02-10T'+hm+':00-08:00';
  const inventory={distru:time('10:52'),nabis:time('09:54')};
  assert.deepEqual(inventoryStatus(inventory,time('10:58'),Date.parse(time('11:09'))),{expired:false,late:[],overnight:false});
  const now=Date.parse(time('11:10'));
  assert.deepEqual(inventoryStatus(inventory,time('10:58'),now).late,['Nabis']);
  inventory.nabis=time('10:54');
  assert.deepEqual(inventoryStatus(inventory,time('09:55'),now).late,['Terps sync']);
  assert.equal(inventoryStatus(inventory,time('10:58'),now).expired,false);
  assert.equal(inventoryStatus(inventory,undefined,now).expired,true);
  assert.deepEqual(inventoryStatus({distru:null,nabis:time('12:54')},time('10:58'),now).late,['Distru','Nabis']);
});
test('the previous evening is expected overnight until the first import is due in Pacific time',()=>{
  for(const [evening,morning,offset] of [
    ['2026-03-07T17:52:00-08:00','2026-03-08','-07:00'],
    ['2026-10-31T17:52:00-07:00','2026-11-01','-08:00'],
    ['2026-12-31T17:52:00-08:00','2027-01-01','-08:00']]){
    const inventory={distru:evening,nabis:evening};
    const time=hm=>morning+'T'+hm+':00'+offset;
    const before=Date.parse(time('05:09'));
    assert.deepEqual(inventoryStatus(inventory,time('04:28'),Date.parse(time('04:51'))),{expired:false,overnight:true,late:[]});
    assert.deepEqual(inventoryStatus(inventory,time('04:58'),before),{expired:false,overnight:false,late:[]});
    assert.equal(inventoryStatus({...inventory,nabis:evening.replace('17:52','16:54')},time('04:58'),before).expired,true);
    assert.deepEqual(inventoryStatus(inventory,time('04:58'),Date.parse(time('05:10'))).late,['Distru','Nabis']);
    assert.equal(inventoryStatus({nabis:time('04:54'),distru:time('04:52')},time('04:58'),Date.parse(time('05:10'))).expired,false);
  }
});
test('availability stays distinct from zero, holds, stale counts and history',()=>{
  assert.match(stock(active,true,false),/Distru<\/th><td>3<\/td><td>1<\/td><td>2<\/td>/);
  assert.match(stock({...active,allocation:null},true,false),/3<\/td><td>–<\/td><td>–.*Only the on-hand/s);
  assert.match(stock({...active,n:{qty:4,avail:-3}},true,false),/4<\/td><td>7<\/td><td>0.*3 more units committed/s);
  assert.match(stock({...active,n:{qty:2,avail:3}},true,false),/2<\/td><td>–<\/td><td>3/);
  assert.match(stock(unavailable,true,false),/6 on hold/);
  assert.doesNotMatch(stock(active,true,true),/<table|on hand/i);
  assert.doesNotMatch(stock(prior,true,false),/<table|on hand/i);
});

test('unavailable batches separate first observation from a future package date',()=>{
  const r={...unavailable,timeline:{source:'distru',first:'2026-05-01',asOf:'2026-05-04',packaged:'2026-05-11',stage:'unsubmitted'}};
  const html=batchTable([r],{...view,group:'Review',sort:'seen'},false);
  assert.match(html,/First seen.*May 1, 2026.*Distru · 3 days ago.*no lab submission.*May 11, 2026 \(future date\)/s);
  assert.doesNotMatch(html,/Lab received|drive\.google|Invalid Date/);
  const earlier={...unavailable,timeline:{source:'nabis',first:'2026-04-03',asOf:'2026-05-04',manufactured:'2026-03-20'}};
  assert.ok(compareBatches(earlier,r,'seen')<0);
  assert.ok(compareBatches(earlier,r,'seen',true)>0);
  assert.ok(compareBatches(earlier,unavailable,'seen',true)<0);
  const mixed=batchTable([earlier],{...view,group:'all'},false);
  assert.match(mixed,/manufacture date Mar 20, 2026.*First seen in Nabis · Apr 3, 2026/s);
  assert.doesNotMatch(mixed,/future date/);
});
test('lab status filters distinguish transfer paperwork, submission and receipt',()=>{
  const rows=['manifest','submitted','received'].map((stage,i)=>({...unavailable,i,timeline:{stage,event:'2026-04-15'}}));
  const html=batchTable(rows,{...view,group:'Review'},false);
  assert.match(html,/Receipt is unconfirmed.*Manifest created Apr 15, 2026.*test submission.*Sample received Apr 15, 2026/s);
  assert.doesNotMatch(html,/Not tested|drive\.google/);
  assert.match(reasonChoices(rows,''),/Transfer created.*Submitted for testing.*Lab received sample/s);
});
