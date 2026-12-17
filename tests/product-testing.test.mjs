import {test} from 'node:test';
import assert from 'node:assert/strict';
import {searchIndex,matches,summary} from '../product-testing.mjs';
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
