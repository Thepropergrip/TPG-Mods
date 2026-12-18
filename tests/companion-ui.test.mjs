import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mountCompanion} from '../site/testing/companion.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
// Small DOM adapter exercises the actual asynchronous portal controller, including
// responses arriving after a new task replaces the previous one.
function fixture(mode='kneeboard'){
 const originals={navigator:Object.getOwnPropertyDescriptor(globalThis,'navigator'),window:globalThis.window,confirm:globalThis.confirm,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};
 Object.defineProperty(globalThis,'navigator',{value:{userAgent:'Windows'},configurable:true});
 const navigations=[],timers=new Map();let timerId=0;
 globalThis.window={location:{assign:url=>navigations.push(url)}};
 globalThis.confirm=()=>true;
 globalThis.setInterval=callback=>{timers.set(++timerId,callback);return timerId;};globalThis.clearInterval=id=>timers.delete(id);
 const nodes=new Map(),node=selector=>{if(!nodes.has(selector))nodes.set(selector,{hidden:false,disabled:true,value:'',textContent:'',innerHTML:'',classList:{toggle(){}},querySelector(){return null;},querySelectorAll(){return [];},addEventListener(){},setAttribute(){},dataset:{}});return nodes.get(selector);};
 const commands=(mode==='mod'?['apply']:['add','overwrite']).map(command=>({...node(command),dataset:{helperCommand:command}}));
 const container={isConnected:true,innerHTML:'',querySelector:node,querySelectorAll:selector=>selector==='[data-helper-command]'?commands:[],closest:()=>null};
 let count=0,report={stage:'waiting',report:{}},deferred,commandWait;
 const sent=[];
 const api=async(path,options)=>{
  if(path==='/companion/jobs')return {id:'job-'+(++count),launch:'tpg-raider://start?ticket='+count,setup:'/setup/'+count};
  if(options){sent.push({path,...options.body});if(commandWait&&options.body?.command!=='close'){const pending=commandWait;commandWait=null;await pending;}return {ok:true};}
  if(deferred){const pending=deferred;deferred=null;return pending;}
  return report;
 };
 const state=mountCompanion(container,{api,modId:'raider',mode,releases:[{version:'0.49.16'}]});
 return {container,state,node,commands,navigations,sent,get count(){return count;},set report(value){report=value;},defer(value){deferred=value;},deferCommand(value){commandWait=value;},poll:()=>Array.from(timers.values()).at(-1)?.(),restore(){state.dispose();Object.defineProperty(globalThis,'navigator',originals.navigator);globalThis.window=originals.window;globalThis.confirm=originals.confirm;globalThis.setInterval=originals.setInterval;globalThis.clearInterval=originals.clearInterval;}};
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

test('a closed or offline kneeboard tool has a working fresh-check action instead of gray install buttons',async()=>{
 for(const closed of [true,false]){
  const f=fixture();try{
   await tick();f.report={stage:'analyzed',offline:!closed,report:{toolClosed:closed,rows:[{path:'KNEEBOARD/new.png',status:'missing',bytes:10}],installedVersion:'0.49.16',latestVersion:'0.49.16'}};await f.poll();
   assert.equal(f.node('[data-helper-reconnect]').hidden,false);assert.equal(f.node('[data-helper-reconnect]').disabled,false);
   assert.equal(f.commands[0].hidden,true);assert.equal(f.commands[1].hidden,true);
   assert.match(f.node('[data-helper-explanation]').textContent,/Start Kneeboard Check/);
   f.report={stage:'waiting',report:{}};await f.node('[data-helper-reconnect]').onclick();
   assert.equal(f.count,2);assert.deepEqual(f.navigations,['tpg-raider://start?ticket=2']);
   f.report={stage:'analyzed',report:{rows:[{path:'KNEEBOARD/new.png',status:'missing',bytes:10}]}};await f.poll();
   assert.equal(f.commands[0].hidden,false);assert.equal(f.commands[0].disabled,false);assert.equal(f.node('[data-helper-reconnect]').hidden,true);
   assert.ok(f.container.innerHTML.includes('Add missing Pages'));assert.ok(!f.container.innerHTML.includes('Add missing filenames'));
  }finally{f.restore();}
 }
});

test('a poll arriving while an install request is being sent cannot briefly re-enable the controls',async()=>{
 const f=fixture();try{
  await tick();f.report={stage:'analyzed',report:{rows:[{path:'KNEEBOARD/new.png',status:'missing',bytes:10}]}};await f.poll();
  let finish;f.deferCommand(new Promise(resolve=>finish=resolve));const sending=f.commands[0].onclick();
  await f.poll();assert.equal(f.state.busy,true);assert.equal(f.commands[0].disabled,true);assert.equal(f.node('[data-helper-close]').disabled,true);
  finish();await sending;assert.equal(f.sent.filter(item=>item.command==='add').length,1);
  f.report={stage:'installing',pending:true,report:{}};await f.poll();assert.equal(f.state.busy,true);
  f.report={stage:'complete',report:{rows:[{path:'KNEEBOARD/new.png',status:'present',bytes:10}]}};await f.poll();assert.equal(f.state.busy,false);assert.equal(f.commands[1].disabled,false);
 }finally{f.restore();}
});

test('a failed job poll keeps a fresh-check action available',async()=>{
 const f=fixture();try{
  await tick();f.report={stage:'analyzed',report:{rows:[{path:'KNEEBOARD/new.png',status:'missing',bytes:10}]}};await f.poll();
  const failure=Promise.reject(Error('The release changed. Open the tool again.'));f.defer(failure);await f.poll();
  assert.equal(f.node('[data-helper-reconnect]').hidden,false);assert.equal(f.node('[data-helper-reconnect]').disabled,false);
  f.report={stage:'waiting',report:{}};await f.node('[data-helper-reconnect]').onclick();assert.equal(f.count,2);
 }finally{f.restore();}
});

test('a stale poll delivered after an install request is acknowledged cannot re-enable install buttons',async()=>{
 const f=fixture();try{
  const report={stage:'analyzed',report:{rows:[{path:'KNEEBOARD/new.png',status:'missing',bytes:10}]}};
  await tick();f.report=report;await f.poll();
  let reply;f.defer(new Promise(resolve=>reply=resolve));const stale=f.poll();
  await f.commands[0].onclick();reply(report);await stale;
  assert.equal(f.state.busy,true);assert.equal(f.commands[0].disabled,true);
  f.report={stage:'installing',pending:true,report:{}};await f.poll();assert.equal(f.state.busy,true);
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
 let topic;f.node('[data-helper-help-panel]').querySelector=selector=>({scrollIntoView(){topic=selector;}});f.node('[data-helper-help-panel]').hidden=true;f.node('[data-helper-help]').onclick();assert.equal(topic,'[data-help-step="portal"]');assert.equal(f.node('[data-helper-help-panel]').hidden,false);
 f.report={stage:'analyzed',report:{rows:[{path:'entry.lua',status:'changed',bytes:10}],installedVersion:'0.49.16',latestVersion:'0.49.16'}};await f.poll();assert.equal(f.commands[0].hidden,false);assert.equal(f.commands[0].disabled,false);assert.equal(f.node('[data-helper-title]').textContent,'Update or repair needed');
 f.report={stage:'complete',offline:true,report:{toolClosed:true,rows:[{path:'entry.lua',status:'matching',bytes:0}],installedVersion:'0.49.16',latestVersion:'0.49.16'}};await f.poll();assert.equal(f.node('[data-helper-title]').textContent,'Raider update complete');assert.equal(f.node('[data-helper-status]').hidden,true);f.report={stage:'installing',pending:true,report:{rows:[{path:'entry.lua',status:'changed',bytes:10}]}};await f.poll();f.node('[data-helper-help]').onclick();assert.equal(topic,'[data-help-step="portal"]');
 }finally{f.restore();}
});

test('top help stays in its tool overview even after a scan result',async()=>{
 for(const mode of ['kneeboard','mod']){const f=fixture(mode);try{
  await tick();f.report={stage:'analyzed',report:{installedVersion:'0.49.16',latestVersion:'0.49.16',rows:[{path:'KNEEBOARD/page.png',status:'missing',bytes:10}]}};await f.poll();
  let topic;const panel=f.node('[data-helper-help-panel]');panel.querySelector=selector=>({scrollIntoView(){topic=selector;}});f.node('[data-helper-help]').onclick();
  assert.equal(panel.hidden,false);assert.equal(topic,mode==='kneeboard'?'[data-help-step="kneeboard"]':'[data-help-step="portal"]');
  assert.ok(f.container.innerHTML.includes(mode==='kneeboard'?'How to use Raider kneeboard tools':'How to use the Raider Updater'));
  if(mode==='kneeboard')assert.ok(!f.container.innerHTML.includes('How to use the Raider Updater'));
 }finally{f.restore();}}
});
