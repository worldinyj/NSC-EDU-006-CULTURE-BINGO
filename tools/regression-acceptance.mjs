#!/usr/bin/env node
/** Runs the full node:test regression and reports two independently accepted
 * result sets instead of one blended count:
 *  - local profile  : every test must pass, nothing skipped, and the
 *                     [local-positive] synthetic boundary tests must pass.
 *  - managed profile: (K_SERVICE or NODE_ENV=production present, e.g. AI Studio
 *                     Cloud Run) every test must pass, the [managed-negative]
 *                     tests must pass, and the only skips allowed are
 *                     [local-positive] tests marked not_applicable.
 * A managed result never counts as local positive evidence and vice versa, and
 * neither is evidence of real IAP, deployment or production approval.
 * The script never edits or clears environment variables.
 * Usage: node tools/regression-acceptance.mjs [--sequential] [--out file.json] */
import {run} from 'node:test';
import {readdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {dirname,resolve,basename} from 'node:path';
import {managedRuntimeSignals,runtimeProfile} from './runtime-profile.mjs';
export function classify(records,env=process.env){
 const signals=managedRuntimeSignals(env),profile=runtimeProfile(env);
 const top=records.filter(r=>r.nesting===0);
 const count=(list,k)=>list.filter(r=>r.result===k).length;
 const local=top.filter(r=>r.name.startsWith('[local-positive]')),managedNeg=top.filter(r=>r.name.startsWith('[managed-negative]'));
 const skipped=top.filter(r=>r.result==='skip');
 const totals={tests:top.length,pass:count(top,'pass'),fail:count(top,'fail'),skip:skipped.length};
 const lp={pass:count(local,'pass'),fail:count(local,'fail'),skip:count(local,'skip')};
 const mn={pass:count(managedNeg,'pass'),fail:count(managedNeg,'fail'),skip:count(managedNeg,'skip')};
 const reasons=[];
 if(totals.fail)reasons.push(totals.fail+' failing test(s)');
 if(!mn.pass||mn.fail||mn.skip)reasons.push('managed-negative set incomplete');
 if(profile==='local'){
  if(totals.skip)reasons.push('skips are not allowed in the local profile');
  if(!lp.pass||lp.fail)reasons.push('local-positive set incomplete');
 }else{
  const bad=skipped.filter(r=>!r.name.startsWith('[local-positive]')||!String(r.skipReason).startsWith('not_applicable: managed runtime'));
  if(bad.length)reasons.push(bad.length+' unexpected skip(s)');
  if(lp.pass)reasons.push('local-positive ran inside a managed runtime');
 }
 return {profile,signals,totals,localPositive:{...lp,acceptedHere:profile==='local'&&!reasons.length,status:profile==='local'?(lp.pass&&!lp.fail?'pass':'fail'):'not_applicable'},managedNegative:{...mn,status:mn.pass&&!mn.fail&&!mn.skip?'pass':'fail'},accepted:reasons.length===0,reasons,failing:top.filter(r=>r.result==='fail').map(r=>{const detail=records.filter(x=>x.result==='fail'&&x.file===r.file&&x.error).map(x=>(x.nesting?x.name+': ':'')+x.error);return {file:r.file,name:r.name,...(detail.length?{detail:detail.slice(0,5)}:{})};}),notEvidenceOf:['real IAP authentication','managed deployment','production approval','real participants']};
}
async function main(){
 const args=process.argv.slice(2),root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
 const files=readdirSync(root).filter(f=>f.endsWith('.test.mjs')).sort().map(f=>resolve(root,f));
 const out=args.includes('--out')?args[args.indexOf('--out')+1]:null;
 const records=[];
 const stream=run({files,concurrency:args.includes('--sequential')?1:true});
 stream.on('test:fail',d=>{const e=d.details?.error;const msg=e?String(e.cause?.message??e.message??e).replace(/\s+/g,' ').slice(0,400):undefined;records.push({nesting:d.nesting,name:d.name,file:basename(d.file??''),result:'fail',...(msg?{error:msg}:{})});});
 stream.on('test:pass',d=>records.push({nesting:d.nesting,name:d.name,file:basename(d.file??''),result:d.skip!==undefined&&d.skip!==false?'skip':'pass',skipReason:typeof d.skip==='string'?d.skip:undefined}));
 for await(const _ of stream);
 const summary={files:files.length,...classify(records)};
 const text=JSON.stringify(summary,null,1);
 if(out)writeFileSync(out,text+'\n');
 process.stdout.write(text+'\n');
 process.exitCode=summary.accepted?0:1;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
