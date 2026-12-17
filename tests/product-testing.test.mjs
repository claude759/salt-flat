import {test} from 'node:test';
import assert from 'node:assert/strict';
import {searchIndex,matches,summary,batchTable,compareBatches} from '../product-testing.mjs';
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

const active={...row,group:'Retail',past:false,i:0,n:{avail:0,qty:5},d:[{qty:3}],res:1,history:[]};
const prior={...row,i:1,last:'2026-01-15'};
const view={group:'Retail',sort:'az',reverse:false};
test('each batch has its own row, measured values, stock and report',()=>{
  const other={...active,i:2,b:'ABC-456',lab:{...active.lab,file:'other',total:2.4}};
  const html=batchTable([active,other],view,false);
  assert.equal(html.match(/<tr data-index=/g).length,2);
  const [first,second]=html.split('<tr data-index=').slice(1);
  assert.match(first,/data-open="0".*ABC-123/s);
  assert.match(first,/1\.23%.*β-Pinene.*0\.600%.*19\.10%/s);
  assert.match(first,/<b>0<\/b>.*5 counted.*<b>3<\/b>.*Reservations.*not-for-copy\/view/s);
  assert.doesNotMatch(first,/ABC-456|Camphene|Ocimene|other\/view/);
  assert.match(second,/data-open="2".*ABC-456.*2\.40%.*other\/view/s);
});
test('shelf lookup identifies history, while overdue stock and unverified lab results stay hidden',()=>{
  const historical=batchTable([prior],{...view,group:'History'},false);
  assert.match(historical,/Last in stock.*COA date.*Jan 15, 2026.*Jan 1, 2026/s);
  assert.doesNotMatch(historical,/Nabis|Distru/);
  const mixed=batchTable([active,prior],{...view,group:'all'},true);
  assert.match(mixed,/Update overdue.*Last stocked Jan 15, 2026/s);
  assert.doesNotMatch(mixed,/5 counted|Reservations/);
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
