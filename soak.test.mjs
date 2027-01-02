import test from 'node:test';import assert from 'node:assert/strict';import {runSoak,SOAK_LIMITS} from './tools/soak.mjs';
// Short synthetic soak (about 20 s): back-to-back 60-guest classes on one local
// server instance with a controlled clock. 2-hour class slots make the 4-hour
// session/auth expiry path run; pauseMs paces it so it does not starve the
// timing-sensitive UI tests node --test runs beside it. Full run: npm run test:soak.
test('soak: back-to-back 60-guest classes stay error-free, fast and flat on heap',{timeout:60000},async t=>{
 const out=await runSoak({seconds:18,sampleEveryMs:5000,pauseMs:50,classSlotMs:2*60*60*1000});
 t.diagnostic(JSON.stringify(out.result)+' gcExposed='+out.gcExposed);
 assert.equal(out.gcExposed,true,'heap must be measured after a full GC');
 assert.ok(out.result.classes>=2,"at least two whole classes ran");
 assert.ok(out.samples.length>=2,'periodic samples were recorded');
 assert.equal(out.result.errors,SOAK_LIMITS.maxErrors,out.failures.join('; '));
 assert.ok(out.result.p95ms<=SOAK_LIMITS.maxP95Ms,out.failures.join('; '));
 assert.ok(out.result.heapEndMB<=out.result.heapAfterFirstClassMB*SOAK_LIMITS.maxHeapGrowth,out.failures.join('; '));
 assert.equal(out.ok,true,out.failures.join('; '));
});
