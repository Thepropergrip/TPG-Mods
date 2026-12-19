import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mountCompanion} from '../site/testing/companion.js';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
// Small DOM adapter exercises the actual asynchronous portal controller, including
// responses arriving after a new task replaces the previous one.
function fixture(mode='kneeboard',separateMaintenance=false){
 const originals={navigator:Object.getOwnPropertyDescriptor(globalThis,'navigator'),window:globalThis.window,confirm:globalThis.confirm,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval};
 Object.defineProperty(globalThis,'navigator',{value:{userAgent:'Windows'},configurable:true});
 const navigations=[],timers=new Map();let timerId=0;
 globalThis.window={location:{assign:url=>navigations.push(url)}};
 globalThis.confirm=()=>true;
 globalThis.setInterval=callback=>{timers.set(++timerId,callback);return timerId;};globalThis.clearInterval=id=>timers.delete(id);
 const nodes=new Map(),node=selector=>{if(!nodes.has(selector))nodes.set(selector,{hidden:false,disabled:true,value:'',textContent:'',innerHTML:'',classList:{toggle(){}},querySelector(){return null;},querySelectorAll(){return [];},addEventListener(){},setAttribute(){},dataset:{}});return nodes.get(selector);};
 const commands=(mode==='mod'?['apply']:['add','overwrite']).map(command=>({...node(command),dataset:{helperCommand:command}}));
 let maintenanceMoved=false;const maintenanceContainer=separateMaintenance?{append(){maintenanceMoved=true;},querySelector:node}:null;
 const container={isConnected:true,innerHTML:'',querySelector:selector=>maintenanceMoved&&selector==='[data-helper-uninstall]'?null:node(selector),querySelectorAll:selector=>selector==='[data-helper-command]'?commands:[],closest:()=>null};
 let count=0,report={stage:'waiting',report:{}},deferred,commandWait;
 const sent=[],created=[];let createError,commandError;
 const api=async(path,options)=>{
  if(path==='/companion/jobs'){if(createError){const e=createError;createError=null;throw e;}created.push(options.body);return {id:'job-'+(++count),launch:'tpg-raider://start?ticket='+count,setup:'/setup/'+count};}
  if(options){if(commandError&&options.body?.command!=='close'){const e=commandError;commandError=null;throw e;}sent.push({path,...options.body});if(commandWait&&options.body?.command!=='close'){const pending=commandWait;commandWait=null;await pending;}return {ok:true};}
  if(deferred){const pending=deferred;deferred=null;return pending;}
  return report;
 };
 const state=mountCompanion(container,{api,modId:'raider',mode,releases:[{version:'0.49.16'}],maintenanceContainer});
 return {container,state,node,commands,navigations,sent,created,failCreate(error){createError=error;},failCommand(error){commandError=error;},get count(){return count;},set report(value){report=value;},defer(value){deferred=value;},deferCommand(value){commandWait=value;},poll:()=>Array.from(timers.values()).at(-1)?.(),restore(){state.dispose();Object.defineProperty(globalThis,'navigator',originals.navigator);globalThis.window=originals.window;globalThis.confirm=originals.confirm;globalThis.setInterval=originals.setInterval;globalThis.clearInterval=originals.clearInterval;}};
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

test('closing the native tool preserves actionable results and continues the chosen action after reopening',async()=>{
 for(const mode of ['kneeboard','mod'])for(const offline of [false,true])for(const command of (mode==='kneeboard'?['add','overwrite']:['apply'])){
  const f=fixture(mode);try{
   await tick();const rows=[{path:mode==='kneeboard'?'KNEEBOARD/new.png':'entry.lua',status:mode==='kneeboard'?'missing':'changed',bytes:10}];
   f.report={stage:'analyzed',offline,report:{toolClosed:!offline,rows,installedVersion:'0.49.16',latestVersion:'0.49.16'}};await f.poll();const button=f.commands.find(b=>b.dataset.helperCommand===command);
   assert.equal(button.hidden,false);assert.equal(button.disabled,false);assert.equal(f.node('[data-helper-result]').hidden,false);const files=f.node('[data-helper-files]').innerHTML;
   f.report={stage:'waiting',report:{}};await button.onclick();await button.onclick();assert.equal(f.count,2);assert.equal(f.created[1].resumeFrom,'job-1');assert.deepEqual(f.navigations,['tpg-raider://start?ticket=2']);assert.equal(f.node('[data-helper-result]').hidden,false);assert.equal(f.node('[data-helper-files]').innerHTML,files);assert.equal(f.state.busy,true);assert.equal(f.sent.filter(r=>r.command===command).length,0);
   f.report={stage:'analyzing',report:{}};await f.poll();assert.equal(f.node('[data-helper-result]').hidden,false);assert.equal(button.disabled,true);
   f.report={stage:'analyzed',report:{rows,installedVersion:'0.49.16',latestVersion:'0.49.16'}};await f.poll();assert.deepEqual(f.sent.filter(r=>r.command===command),[{path:'/companion/jobs/job-2',command}]);assert.equal(f.state.busy,true);
   f.report={stage:'installing',pending:true,report:{}};await f.poll();assert.equal(f.state.busy,true);
   f.report={stage:'complete',report:{rows:rows.map(r=>({...r,status:'matching'})),installedVersion:'0.49.16',latestVersion:'0.49.16'}};await f.poll();assert.equal(f.state.busy,false);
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

test('cancelled confirmation or pending reconnect never sends an installation command',async()=>{
 const f=fixture();try{await tick();const rows=[{path:'KNEEBOARD/a.png',status:'missing',bytes:1}];f.report={stage:'analyzed',report:{toolClosed:true,rows}};await f.poll();globalThis.confirm=()=>false;await f.commands[0].onclick();assert.equal(f.count,1);globalThis.confirm=()=>true;await f.commands[0].onclick();assert.equal(f.count,2);f.node('[data-helper-cancel-action]').onclick();assert.equal(f.state.busy,false);assert.equal(f.commands[0].disabled,false);assert.equal(f.node('[data-helper-result]').hidden,false);assert.equal(f.sent.filter(x=>['add','overwrite','apply'].includes(x.command)).length,0);assert.ok(f.sent.some(x=>x.command==='close'));}finally{f.restore();}
});
test('a reopened tool closing again stops cleanly without an automatic scan loop',async()=>{
 const f=fixture();try{await tick();const report={stage:'analyzed',report:{toolClosed:true,rows:[{path:'KNEEBOARD/a.png',status:'missing',bytes:1}]}};f.report=report;await f.poll();await f.commands[0].onclick();f.report=report;await f.poll();assert.equal(f.count,2);assert.equal(f.commands[0].disabled,false);assert.equal(f.state.busy,false);assert.equal(f.sent.filter(x=>x.command==='add').length,0);}finally{f.restore();}
});
test('reopening skips Add or Apply when the fresh scan finds no work',async()=>{
 for(const mode of ['kneeboard','mod']){const f=fixture(mode);try{await tick();f.report={stage:'analyzed',report:{toolClosed:true,rows:[{path:'a.png',status:'missing',bytes:1}]}};await f.poll();await f.commands[0].onclick();f.report={stage:'analyzed',report:{rows:[{path:'a.png',status:'matching',bytes:1}]}};await f.poll();assert.equal(f.state.busy,false);assert.equal(f.sent.filter(x=>x.command!=='close').length,0);assert.match(f.node('[data-helper-status]').textContent,/nothing to install/);}finally{f.restore();}}
});
test('a changed release blocks the remembered action and requires a fresh review',async()=>{
 const f=fixture();try{await tick();f.report={stage:'analyzed',report:{toolClosed:true,rows:[{path:'a.png',status:'missing',bytes:1}]}};await f.poll();f.failCreate(Error('The release changed. Start a new check and review its results before installing.'));await f.commands[0].onclick();assert.equal(f.count,1);assert.equal(f.state.busy,false);assert.equal(f.commands[0].disabled,true);assert.equal(f.node('[data-helper-reconnect]').hidden,false);assert.equal(f.sent.length,0);assert.match(f.node('[data-helper-status]').textContent,/release changed/);}finally{f.restore();}
});
test('closing between the displayed scan and action click reconnects and preserves the action',async()=>{
 const f=fixture();try{await tick();const rows=[{path:'a.png',status:'missing',bytes:1}];f.report={stage:'analyzed',report:{rows}};await f.poll();f.failCommand(Error('Start a new check to reconnect the Raider tool'));await f.commands[0].onclick();assert.equal(f.count,2);f.report={stage:'analyzed',report:{rows}};await f.poll();assert.equal(f.sent.filter(x=>x.command==='add').length,1);}finally{f.restore();}
});
test('an uncertain command response stays locked until a fresh status confirms the job',async()=>{
 const f=fixture();try{await tick();const rows=[{path:'a.png',status:'missing',bytes:1}];f.report={stage:'analyzed',report:{rows}};await f.poll();f.failCommand(Error('Network interrupted'));await f.commands[0].onclick();assert.equal(f.state.busy,true);assert.equal(f.commands[0].disabled,true);assert.equal(f.count,1);f.report={stage:'installing',pending:true,report:{rows}};await f.poll();assert.equal(f.state.busy,true);assert.equal(f.commands[0].disabled,true);assert.equal(f.count,1);f.report={stage:'complete',report:{rows:rows.map(x=>({...x,status:'present'}))}};await f.poll();assert.equal(f.state.busy,false);}finally{f.restore();}
});

test('a close acknowledgement racing with an accepted action reopens once instead of losing the action',async()=>{
 const f=fixture();try{await tick();const rows=[{path:'a.png',status:'missing',bytes:1}];f.report={stage:'analyzed',report:{rows}};await f.poll();await f.commands[0].onclick();f.report={stage:'analyzed',report:{toolClosed:true,rows}};await f.poll();assert.equal(f.count,2);assert.equal(f.navigations.length,1);f.report={stage:'analyzed',report:{rows}};await f.poll();assert.equal(f.sent.filter(x=>x.command==='add'&&x.path.endsWith('job-2')).length,1);f.report={stage:'analyzed',report:{toolClosed:true,rows}};await f.poll();assert.equal(f.count,2);assert.equal(f.navigations.length,1);assert.equal(f.commands[0].disabled,false);}finally{f.restore();}
});

test('a lost status connection after sending an action retries status without starting another scan',async()=>{
 const f=fixture();try{await tick();const rows=[{path:'a.png',status:'missing',bytes:1}];f.report={stage:'analyzed',report:{rows}};await f.poll();await f.commands[0].onclick();f.defer(Promise.reject(Error('Network unavailable')));await f.poll();assert.equal(f.state.busy,true);assert.equal(f.node('[data-helper-retry-status]').hidden,false);assert.equal(f.commands[0].disabled,true);assert.equal(f.count,1);f.report={stage:'complete',report:{rows:rows.map(x=>({...x,status:'present'}))}};f.node('[data-helper-retry-status]').onclick();await tick();assert.equal(f.count,1);assert.equal(f.state.busy,false);assert.equal(f.node('[data-helper-retry-status]').hidden,true);assert.equal(f.sent.filter(x=>x.command==='add').length,1);}finally{f.restore();}
});
test('a pending reopen timeout keeps the saved results and sends no installation action',async()=>{
 const f=fixture(),now=Date.now;try{await tick();f.report={stage:'analyzed',report:{toolClosed:true,rows:[{path:'a.png',status:'missing',bytes:1}]}};await f.poll();await f.commands[0].onclick();Date.now=()=>now()+6*60000;f.report={stage:'waiting',report:{}};await f.poll();assert.equal(f.state.busy,false);assert.equal(f.commands[0].disabled,false);assert.equal(f.node('[data-helper-result]').hidden,false);assert.equal(f.sent.filter(x=>x.command==='add').length,0);assert.match(f.node('[data-helper-status]').textContent,/did not connect in time/);}finally{Date.now=now;f.restore();}
});

test('the kneeboard footer keeps uninstall wired after moving below regular downloads',async()=>{
 const f=fixture('kneeboard',true);try{await tick();let prevented=false;await f.node('[data-helper-uninstall]').onclick({preventDefault(){prevented=true;}});assert.equal(prevented,true);assert.ok(f.navigations.includes('tpg-raider://uninstall'));assert.ok(!f.sent.some(s=>['add','overwrite','apply'].includes(s.command)));}finally{f.restore();}
});
