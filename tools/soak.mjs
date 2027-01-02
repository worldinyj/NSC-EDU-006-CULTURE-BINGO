/** Synthetic soak (long-run stability) check for the local classroom server.
 *
 * Runs whole classes back to back against ONE in-process server instance
 * (createServer from ../server.mjs, loopback only, no data file, no network):
 * 60 synthetic guests per class, every round of the pack, guests poll state
 * like the real client (one poll per 1.5 s of class time), submit once per
 * round, the instructor closes / reveals / moves on, finishes and closes the
 * practice choice. Synthetic content only (the bundled fictional demo pack).
 *
 * Time: the server runs on a clock this script controls. Each poll "tick"
 * advances it by 1.5 s, and each class occupies a 30-minute slot of class
 * time (class plus break), so per-IP and per-token rate limits are met the same
 * way a real classroom meets them, and the 4-hour session/auth expiry paths are
 * exercised during a long run. Wall-clock time only decides how long to run.
 *
 * Every 30 s (wall clock) it records heapUsed (after a full GC), request p95
 * latency for that window and the error count. At the end it prints ONE JSON
 * line and exits non-zero if errors > 0, if end heap > 1.5x the heap after the
 * first class, or if overall p95 > 250 ms.
 *
 * Usage: node --expose-gc tools/soak.mjs [--minutes 30] [--seconds N]
 * (Without --expose-gc it turns GC exposure on through node:v8 itself.) */
import v8 from 'node:v8';
import vm from 'node:vm';
import {randomInt} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {createServer} from '../server.mjs';

export const SOAK_LIMITS=Object.freeze({maxErrors:0,maxHeapGrowth:1.5,maxP95Ms:250});
const PACK_ID='BINGO-DEMO-001',HOST_KEY='soak-local-host-key-0001',TICK_MS=1500,ROUND_SEC=30;
const MB=1024*1024;

function getGc(){
 if(typeof globalThis.gc==='function')return globalThis.gc;
 try{v8.setFlagsFromString('--expose-gc');const gc=vm.runInNewContext('gc');if(typeof gc==='function')return gc;}catch{}
 return null;
}

// Fixed-size latency histogram (0.1 ms bins up to 2 s, plus overflow) so a
// 30-minute run does not itself grow the heap by keeping every sample.
class Histogram{
 constructor(){this.bins=new Uint32Array(20001);this.count=0;}
 add(ms){const i=Math.min(20000,Math.max(0,Math.round(ms*10)));this.bins[i]++;this.count++;}
 percentile(p){if(!this.count)return 0;const want=Math.ceil(this.count*p);let seen=0;for(let i=0;i<this.bins.length;i++){seen+=this.bins[i];if(seen>=want)return i/10;}return 2000;}
 reset(){this.bins.fill(0);this.count=0;}
}

export async function runSoak({minutes,seconds,guests=60,sampleEveryMs=30000,classSlotMs=30*60*1000,pauseMs=0,log=()=>{}}={}){
 // pauseMs: optional real-time pause per poll tick, so a short in-suite run
 // leaves CPU for timing-sensitive tests running beside it.
 const durationMs=seconds!=null?seconds*1000:(minutes??30)*60000;
 const gc=getGc();
 const heap=()=>{if(gc){gc();gc();}return process.memoryUsage().heapUsed;};
 let now=1_700_000_000_000;
 const {server}=createServer({hostKey:HOST_KEY,clock:()=>now,dataFile:null});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port+'/api/v1';
 const all=new Histogram(),win=new Histogram();
 let requests=0,errors=0,classes=0;const errorSamples=[];
 const fault=(what)=>{errors++;if(errorSamples.length<10)errorSamples.push(what);};

 async function req(path,method='GET',body,token){
  const headers={};if(token)headers.Authorization='Bearer '+token;if(body!==undefined)headers['Content-Type']='application/json';
  const t0=performance.now();let status=0,x=null;
  try{const res=await fetch(base+path,{method,headers,...(body!==undefined?{body:JSON.stringify(body)}:{})});status=res.status;x=await res.json();}
  catch(e){x={error:{code:'CLIENT_'+(e.code||e.name)}};}
  const ms=performance.now()-t0;all.add(ms);win.add(ms);requests++;
  if(status<200||status>=300)fault(method+' '+path.replace(/[a-f0-9-]{36}/g,':id')+' -> '+status+' '+(x?.error?.code??''));
  return {status,x};
 }

 const startedAt=performance.now();let lastSampleAt=startedAt;const samples=[];
 const heapStart=heap();let heapMax=heapStart,heapAfterFirst=null;
 function maybeSample(force=false){
  const t=performance.now();if(!force&&t-lastSampleAt<sampleEveryMs)return;
  lastSampleAt=t;const h=heap();heapMax=Math.max(heapMax,h);
  const s={tSec:Math.round((t-startedAt)/1000),classes,requests,errors,heapUsedMB:+(h/MB).toFixed(2),windowP95ms:win.percentile(.95),windowRequests:win.count};
  samples.push(s);win.reset();log(s);
 }

 async function tick(guestList,hostToken,sid,onGuestState){
  const p='/sessions/'+sid+'/state';
  const [hostState]=await Promise.all([req(p,'GET',undefined,hostToken),...guestList.map(async g=>{const r=await req(p,'GET',undefined,g.token);if(r.status===200&&onGuestState)await onGuestState(g,r.x);})]);
  now+=TICK_MS;maybeSample();if(pauseMs)await sleep(pauseMs);
  return hostState.x;
 }

 async function runClass(){
  const classStart=now;
  const host=(await req('/auth/host','POST',{key:HOST_KEY})).x.token;
  const pack=(await req('/packs','GET',undefined,host)).x.find?.(p=>p.id===PACK_ID);
  if(!pack){fault('pack missing');return;}
  const created=(await req('/sessions','POST',{packId:PACK_ID,packVersion:pack.version,roundCount:pack.roundCount,durationSec:ROUND_SEC},host)).x;
  const sid=created.sid,prefix='/sessions/'+sid;
  if(!sid){fault('session not created');return;}
  const list=await Promise.all(Array.from({length:guests},async()=>{
   const token=(await req('/auth/guest','POST',{})).x.token;
   const j=await req('/sessions/join','POST',{code:created.code},token);
   return {token,board:j.x?.me?.board?.map(t=>t.id)??[],marked:new Set(),submittedRid:null,submitAt:0,pass:false};
  }));
  let hs=await tick(list,host,sid);if(hs.participants!==guests)fault('participants '+hs.participants);
  const cmd=async(action,state)=>{const r=await req(prefix+'/command','POST',{action,expectedRevision:state.revision,...(state.round?{roundId:state.round.rid}:{})},host);return r.x;};
  hs=await cmd('start',hs);
  for(let i=0;i<pack.roundCount;i++){
   const rid=hs.round?.rid;if(!rid){fault('no round '+i);return;}
   const waitForDeadline=i%4===3; // every 4th round the server's own deadline closes it
   for(const g of list){g.submitAt=randomInt(0,5);g.pass=randomInt(0,10)===0;}
   let t=0;
   const onOpen=async(g,st)=>{
    if(st.phase!=='ROUND_OPEN'||st.round?.rid!==rid||g.submittedRid===rid||t<g.submitAt)return;
    g.submittedRid=rid;const free=g.board.filter(x=>!g.marked.has(x));
    const b=g.pass||!free.length?{type:'pass',idempotencyKey:'soak-'+rid+'-'+g.token.slice(0,12)}:{type:'select',tileId:free[randomInt(0,free.length)],idempotencyKey:'soak-'+rid+'-'+g.token.slice(0,12)};
    await req(prefix+'/rounds/'+rid+'/submit','POST',b,g.token);
   };
   for(;;t++){
    hs=await tick(list,host,sid,onOpen);
    if(hs.phase!=='ROUND_OPEN')break;
    if(!waitForDeadline&&hs.round.submittedCount===guests)break;
    if(t>ROUND_SEC*1000/TICK_MS+5){fault('round '+i+' never closed');return;}
   }
   if(hs.phase==='ROUND_OPEN'){hs=await cmd('close',hs);}else if(hs.phase!=='ROUND_CLOSED')fault('phase after deadline '+hs.phase);
   hs=await cmd('reveal',hs);
   const agg=hs.round?.reveal?.aggregate;if(agg?.submitted!==guests)fault('round '+i+' submitted '+agg?.submitted);
   hs=await tick(list,host,sid,async(g,st)=>{if(st.phase==='ROUND_REVEALED')for(const m of st.me.marked)g.marked.add(m);});
   hs=await cmd(i+1<pack.roundCount?'next':'finish',hs);
  }
  if(hs.phase!=='FINISHED'){fault('not finished: '+hs.phase);return;}
  await tick(list,host,sid,async(g,st)=>{if(st.phase==='FINISHED'&&st.practiceCollection==='open')await req(prefix+'/practice','PUT',{tileId:g.board[randomInt(0,g.board.length)]},g.token);});
  hs=await tick([],host,sid);
  hs=await cmd('closePractice',hs);
  await tick(list,host,sid);
  await req('/auth/logout','POST',{},host);
  classes++;
  now=Math.max(now,classStart+classSlotMs); // class slot incl. break before the next class
 }

 try{
  do{await runClass();if(heapAfterFirst===null){heapAfterFirst=heap();heapMax=Math.max(heapMax,heapAfterFirst);}}
  while(performance.now()-startedAt<durationMs&&errors===0);
  maybeSample(true);
 }finally{await new Promise(r=>server.close(r));}
 const heapEnd=samples.at(-1).heapUsedMB*MB;
 const result={minutes:+((performance.now()-startedAt)/60000).toFixed(2),classes,requests,errors,p95ms:all.percentile(.95),heapStartMB:+(heapStart/MB).toFixed(2),heapEndMB:+(heapEnd/MB).toFixed(2),heapMaxMB:+(heapMax/MB).toFixed(2),heapAfterFirstClassMB:+(heapAfterFirst/MB).toFixed(2)};
 const failures=[];
 if(errors>SOAK_LIMITS.maxErrors)failures.push('errors='+errors+' ('+errorSamples.join('; ')+')');
 if(heapEnd>heapAfterFirst*SOAK_LIMITS.maxHeapGrowth)failures.push('heap end '+result.heapEndMB+'MB > '+SOAK_LIMITS.maxHeapGrowth+'x after first class '+result.heapAfterFirstClassMB+'MB');
 if(result.p95ms>SOAK_LIMITS.maxP95Ms)failures.push('p95 '+result.p95ms+'ms > '+SOAK_LIMITS.maxP95Ms+'ms');
 return {result,ok:failures.length===0,failures,samples,gcExposed:Boolean(gc)};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const arg=name=>{const i=process.argv.indexOf('--'+name);if(i<0)return undefined;const v=Number(process.argv[i+1]);if(!Number.isFinite(v)||v<=0){console.error('--'+name+' needs a positive number');process.exit(2);}return v;};
 const out=await runSoak({minutes:arg('minutes'),seconds:arg('seconds'),log:s=>console.error(JSON.stringify({sample:s}))});
 if(!out.gcExposed)console.error('warning: GC not exposed; heap figures include garbage');
 for(const f of out.failures)console.error('SOAK FAIL: '+f);
 console.log(JSON.stringify(out.result));
 process.exitCode=out.ok?0:1;
}
