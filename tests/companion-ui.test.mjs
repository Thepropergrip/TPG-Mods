import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mountCompanion} from '../site/testing/companion.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
// Small DOM adapter exercises the actual asynchronous portal controller, including
// responses arriving after a new task replaces the previous one.
function fixture(mode='kneeboard'){
 const originals={navigator:Object.getOwnPropertyDescriptor(globalThis,'navigator'),window:globalThis.window,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};
 Object.defineProperty(globalThis,'navigator',{value:{userAgent:'Windows'},configurable:true});
 const navigations=[],timers=new Map();let timerId=0;
 globalThis.window={location:{assign:url=>navigations.push(url)}};
 globalThis.setInterval=callback=>{timers.set(++timerId,callback);return timerId;};globalThis.clearInterval=id=>timers.delete(id);
 const nodes=new Map(),node=selector=>{if(!nodes.has(selector))nodes.set(selector,{hidden:false,disabled:true,value:'',textContent:'',innerHTML:'',classList:{toggle(){}},querySelector(){return null;},querySelectorAll(){return [];},addEventListener(){},setAttribute(){},dataset:{}});return nodes.get(selector);};
 const commands=(mode==='mod'?['apply']:['add','overwrite']).map(command=>({...node(command),dataset:{helperCommand:command}}));
 const container={isConnected:true,innerHTML:'',querySelector:node,querySelectorAll:selector=>selector==='[data-helper-command]'?commands:[],closest:()=>null};
 let count=0,report={stage:'waiting',report:{}},deferred;
 const api=async(path,options)=>{
  if(path==='/companion/jobs')return {id:'job-'+(++count),launch:'tpg-raider://start?ticket='+count,setup:'/setup/'+count};
  if(options)return {ok:true};
  if(deferred){const pending=deferred;deferred=null;return pending;}
  return report;
 };
 const state=mountCompanion(container,{api,modId:'raider',mode,releases:[{version:'0.49.16'}]});
 return {container,state,node,commands,navigations,get count(){return count;},set report(value){report=value;},defer(value){deferred=value;},poll:()=>Array.from(timers.values()).at(-1)?.(),restore(){state.dispose();Object.defineProperty(globalThis,'navigator',originals.navigator);globalThis.window=originals.window;globalThis.setInterval=originals.setInterval;globalThis.clearInterval=originals.clearInterval;}};
}
test('kneeboard add and overwrite become available after a check and stay visible',async()=>{
 const f=fixture();try{
  await tick();f.report={stage:'analyzed',report:{installedVersion:'0.49.16',latestVersion:'0.49.16',rows:[{path:'KNEEBOARD/new.png',status:'missing',bytes:10}]}};await f.poll();
  assert.equal(f.commands[0].disabled,false);assert.equal(f.commands[1].disabled,false);assert.equal(f.node('[data-helper-comparison]').hidden,false);
  f.report={stage:'complete',report:{rows:[{path:'KNEEBOARD/new.png',status:'present',bytes:10}]}};await f.poll();
  assert.equal(f.commands[0].disabled,true);assert.equal(f.commands[1].disabled,false);assert.ok(!f.container.innerHTML.includes('data-helper-command="restore"'));
  f.report={stage:'installing',pending:true,report:{}};await f.poll();assert.equal(f.state.busy,true);assert.equal(f.node('[data-helper-progress]').hidden,false);
  let prevented=false;await f.node('[data-helper-uninstall]').onclick({preventDefault(){prevented=true;}});assert.ok(prevented);assert.equal(f.navigations.length,0);
 }finally{f.restore();}
});
test('one Start action launches the prepared link and creates a fresh check when reused',async()=>{
 const f=fixture('mod');try{
  await tick();assert.ok(!f.container.innerHTML.includes('data-helper-new'));assert.ok(f.container.innerHTML.includes('Start Raider Update'));
  let prevented=false;await f.node('[data-helper-open]').onclick({preventDefault(){prevented=true;}});assert.equal(prevented,false);assert.equal(f.count,1);
  await f.node('[data-helper-open]').onclick({preventDefault(){prevented=true;}});assert.equal(f.count,2);assert.deepEqual(f.navigations,['tpg-raider://start?ticket=2']);
 }finally{f.restore();}
});
test('an expired response from an old check cannot overwrite the new comparison or stop its polling',async()=>{
 const f=fixture('mod');try{
  await tick();await f.node('[data-helper-open]').onclick({preventDefault(){}});
  let reject;f.defer(new Promise((_,fail)=>reject=fail));const old=f.poll();
  await f.node('[data-helper-open]').onclick({preventDefault(){}});reject(Error('OLD EXPIRED TASK'));await old;
  assert.ok(!f.node('[data-helper-status]').textContent.includes('OLD EXPIRED TASK'));
  f.report={stage:'analyzed',report:{rows:[{path:'new.lua',status:'changed',bytes:10}],installedVersion:'0.49.15',latestVersion:'0.49.16'}};await f.poll();
  assert.ok(f.node('[data-helper-files]').innerHTML.includes('new.lua'));assert.equal(f.commands[0].disabled,false);
 }finally{f.restore();}
});

test('current result is prominent, repair action hidden, details collapsed and Help available',async()=>{
 const f=fixture('mod');try{await tick();f.report={stage:'analyzed',report:{rows:[{path:'entry.lua',status:'matching',bytes:10}],installedVersion:'0.49.16',latestVersion:'0.49.16'}};await f.poll();
 assert.equal(f.node('[data-helper-icon]').textContent,'✓');assert.equal(f.node('[data-helper-title]').textContent,'Your Raider files are up to date');assert.equal(f.commands[0].hidden,true);assert.equal(f.node('[data-helper-comparison]').open,false);assert.ok(!f.container.innerHTML.includes('Find a file'));
 let topic;f.node('[data-helper-help-panel]').querySelector=selector=>({scrollIntoView(){topic=selector;}});f.node('[data-helper-help-panel]').hidden=true;f.node('[data-helper-help]').onclick();assert.equal(topic,'[data-help-step="result"]');assert.equal(f.node('[data-helper-help-panel]').hidden,false);
 f.report={stage:'analyzed',report:{rows:[{path:'entry.lua',status:'changed',bytes:10}],installedVersion:'0.49.16',latestVersion:'0.49.16'}};await f.poll();assert.equal(f.commands[0].hidden,false);assert.equal(f.commands[0].disabled,false);assert.equal(f.node('[data-helper-title]').textContent,'Update or repair needed');
 f.report={stage:'complete',offline:true,report:{toolClosed:true,rows:[{path:'entry.lua',status:'matching',bytes:0}],installedVersion:'0.49.16',latestVersion:'0.49.16'}};await f.poll();assert.equal(f.node('[data-helper-title]').textContent,'Raider update complete');assert.equal(f.node('[data-helper-status]').hidden,true);f.report={stage:'installing',pending:true,report:{rows:[{path:'entry.lua',status:'changed',bytes:10}]}};await f.poll();f.node('[data-helper-help]').onclick();assert.equal(topic,'[data-help-step="install"]');
 }finally{f.restore();}
});
