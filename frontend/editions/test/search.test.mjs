import { test } from 'node:test';
import assert from 'node:assert/strict';
import { search } from '../search.js';
const roles=[
  {id:1,title:'Product Designer',city:'Pune',team:'Design',skills:['Figma'],pay:60000},
  {id:2,title:'Frontend Engineer',city:'Delhi',mode:'Remote',team:'Engineering',skills:['React'],pay:130000},
  {id:3,title:'Product Engineer',city:'Pune',team:'Engineering',skills:['CSS'],pay:120000},
  {id:4,title:'Brand Manager',city:'Pune',team:'Marketing',skills:[]},
];
const run=(options={})=>search(roles,{query:'',saved:[2,3],...options}).map(x=>x.id);
test('a monthly target includes a matching upper limit and excludes missing pay',()=>{
  assert.deepEqual(run({minSalary:60000,sort:'salary'}),[2,3,1]);
  assert.deepEqual(run({minSalary:130001}),[]);
  assert.deepEqual(run({sort:'salary'}),[2,3,1,4]);
  assert.deepEqual(run(),[1,2,3,4]);
});
test('search, saved list and location work together and keep remote jobs usable',()=>{
  assert.deepEqual(run({query:'Engineering CSS',city:'Pune',onlySaved:true}),[3]);
  assert.deepEqual(run({query:'  react ',city:'Remote'}),[2]);
  assert.deepEqual(run({query:'Designer',onlySaved:true}),[]);
});
