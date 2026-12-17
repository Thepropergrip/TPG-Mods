import {test} from 'node:test';import assert from 'node:assert/strict';import {resultSummary} from '../site/testing/companion-result.js';
test('current, repair, installed and failed results have distinct truthful summaries',()=>{
 const current={stage:'analyzed',installedVersion:'0.49.16',latestVersion:'0.49.16',rows:[{status:'matching',bytes:0},{status:'present',bytes:0}]};
 assert.equal(resultSummary(current).title,'Your Raider files are up to date');assert.equal(resultSummary(current).kind,'success');
 const repair=resultSummary({...current,rows:[...current.rows,{status:'missing',bytes:1048576}]});assert.equal(repair.kind,'attention');assert.equal(repair.needed,1);assert.match(repair.detail,/1.0 MB/);
 assert.equal(resultSummary({...current,stage:'complete'}).title,'Raider update complete');
 assert.equal(resultSummary({...current,stage:'failed',message:'File locked'}).kind,'error');
 assert.equal(resultSummary({...current,installedVersion:'Unknown'}).kind,'attention');
 assert.equal(resultSummary({...current,rows:[]}).kind,'waiting');
 assert.match(resultSummary(current,true).detail,/not page contents/);
});
