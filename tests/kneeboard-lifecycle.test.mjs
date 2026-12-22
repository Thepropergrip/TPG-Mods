import{test}from'node:test';import assert from'node:assert/strict';
import{mountKneeboards}from'../site/testing/kneeboards.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('closing kneeboards while its manifest loads cannot start a stale kneeboard check',async()=>{
 const nodes=new Map(),node=key=>{if(!nodes.has(key))nodes.set(key,{innerHTML:'',textContent:'',disabled:false,hidden:false,querySelector:node,querySelectorAll:()=>[],setAttribute(){}});return nodes.get(key);};
 const container={innerHTML:'',querySelector:node,querySelectorAll:()=>[]};
 let resolve,calls=[],fetches=0;const pending=new Promise(r=>resolve=r),originalFetch=globalThis.fetch;
 globalThis.fetch=async()=>{fetches++;throw Error('Disposed kneeboard requested a download');};
 try{
  const state=mountKneeboards(container,{modId:'raider',modName:'Raider',api:async(path,options)=>{calls.push({path,...options});return pending;}});
  assert.equal(calls.length,1);assert.equal(calls[0].body.kind,'manifest');
  state.dispose();container.innerHTML='Aircraft updater';resolve({url:'/old-manifest'});await tick();await tick();
  assert.equal(fetches,0);assert.equal(container.innerHTML,'Aircraft updater');assert.equal(calls.filter(c=>c.path==='/companion/jobs').length,0);
 }finally{globalThis.fetch=originalFetch;}
});
