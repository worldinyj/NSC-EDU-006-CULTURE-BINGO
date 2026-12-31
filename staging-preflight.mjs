/** Offline NSC-EDU-006 staging readiness checklist.
 * No cloud SDK, credentials, billing, network, provisioning, deploy or delete.
 * A complete checklist is a human review request, never deployment approval.
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { allowedHosts, publishedCatalog, readJsonFile } from './content-review.mjs';

const fail=code=>{throw Object.assign(new Error(code),{code});};
const check=(ok,code)=>{if(!ok)fail(code);};
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
function exact(x,keys,code){check(obj(x)&&keys.every(k=>Object.hasOwn(x,k))&&Object.keys(x).length===keys.length,code);}
const str=(x,re)=>typeof x==='string'&&re.test(x);
const nullable=(x,p)=>x===null||p(x);
const n=(x,min,max)=>Number.isSafeInteger(x)&&x>=min&&x<=max;
const enumValue=(x,values)=>values.includes(x);
const digest40=x=>str(x,/^[0-9a-f]{40}$/);
const revision=x=>str(x,/^0\.[0-9]+\.[0-9]+-dev$/);
const iso=x=>str(x,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x;
const reference=x=>str(x,/^EV-[A-Z0-9-]{3,72}$/);
const safeProject=x=>str(x,/^nsc-edu-006-stg-[a-z0-9][a-z0-9-]{2,12}$/)&&!x.endsWith('-');
const safeOrigin=x=>{
  if(typeof x!=='string'||x.length>180)return false;
  try{
    const u=new URL(x);
    return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash&&u.pathname==='/'&&
      !['localhost','127.0.0.1','[::1]'].includes(u.hostname)&&u.hostname.includes('.')&&
      !u.hostname.endsWith('.local')&&!u.hostname.endsWith('.internal')&&!/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname);
  }catch{return false;}
};
export const CHECKS=Object.freeze({
  sourceRights:'content_expert',
  consentAndPrivacy:'privacy_owner',
  projectIsolation:'service_owner',
  budgetAndStopProcedure:'finance_owner',
  iamAndSecretStorage:'security_owner',
  cloudAdapterAndApprovedOnly:'developer',
  authenticatedStagingSmoke:'developer',
  ttlAndRecursiveDeletion:'privacy_owner',
  redactedLoggingAndAlerts:'security_owner',
  canaryAndRollback:'service_owner',
  physicalPilot:'facilitator',
  releaseSignoff:'release_owner'
});
const RELEASE=['version','commit','tree'];
const RES=['projectId','region','baseOrigin','networkScope','credentialMode','firestoreClientAccess','hostAuth','guestAuth','projectIsolationConfirmed','cloudAdapter','maxInstances','requestConcurrency','maxParticipants','pollIntervalMs','sessionMinutes','classesPerMonth','monthlyBudgetKrw','budgetAlerts','stopProcedure','deployEnabled'];
const RET=['accessHours','rawDays','anonymousAggregateDays','ttlTimestamp','recursiveCleanup','logRawChoices','logTokens','retainRealNames'];
export function estimateTraffic({maxParticipants,pollIntervalMs,sessionMinutes,classesPerMonth}) {
  if(!n(maxParticipants,1,100)||!n(pollIntervalMs,1000,10000)||!n(sessionMinutes,1,180)||!n(classesPerMonth,1,1000))return null;
  const viewers=maxParticipants+2; // educator and projector are separately polled
  const waves=Math.ceil(sessionMinutes*60000/pollIntervalMs);
  const statePollsPerClass=viewers*waves;
  return {viewers,waves,statePollsPerClass,statePollsPerMonth:statePollsPerClass*classesPerMonth,
    averagePollsPerSecond:Math.round(viewers*1000/pollIntervalMs*100)/100,
    scope:'state-poll HTTP estimate only; excludes auth, QR, retries, answers, Firestore reads/writes, cloud cost'};
}
function validate(plan){
  exact(plan,['schemaVersion','app','mode','release','resources','retention','checks'],'PLAN_FIELDS');
  check(plan.schemaVersion===1&&plan.app==='NSC-EDU-006'&&['planning','synthetic_test'].includes(plan.mode),'PLAN_ID');
  exact(plan.release,RELEASE,'RELEASE_FIELDS');
  check(nullable(plan.release.version,revision)&&nullable(plan.release.commit,digest40)&&nullable(plan.release.tree,digest40),'RELEASE_VALUES');
  exact(plan.resources,RES,'RESOURCE_FIELDS');
  const r=plan.resources;
  check(nullable(r.projectId,safeProject)&&nullable(r.region,v=>str(v,/^[a-z]+-[a-z]+[0-9]$/))&&nullable(r.baseOrigin,safeOrigin),'PROJECT_FIELDS_INVALID');
  check(nullable(r.networkScope,v=>enumValue(v,['approved_restricted_staging','approved_test_network']))&&nullable(r.credentialMode,v=>v==='managed_adc_no_key_file')&&r.firestoreClientAccess==='deny_all'&&nullable(r.hostAuth,v=>v==='verified_allowlisted_host')&&nullable(r.guestAuth,v=>v==='anonymous_session_bound'),'AUTH_BOUNDARY');
  check(nullable(r.projectIsolationConfirmed,v=>typeof v==='boolean')&&r.cloudAdapter==='not_implemented'&&r.deployEnabled===false,'DEVELOPMENT_ONLY_GUARD');
  check(nullable(r.maxInstances,v=>n(v,1,10))&&nullable(r.requestConcurrency,v=>n(v,1,100))&&n(r.maxParticipants,1,100)&&n(r.pollIntervalMs,1000,10000)&&nullable(r.sessionMinutes,v=>n(v,1,180))&&nullable(r.classesPerMonth,v=>n(v,1,1000))&&nullable(r.monthlyBudgetKrw,v=>n(v,1,100000000)),'CAPACITY_BUDGET_VALUES');
  check(nullable(r.budgetAlerts,v=>Array.isArray(v)&&v.length===3&&v[0]===50&&v[1]===80&&v[2]===100)&&nullable(r.stopProcedure,v=>v==='human_review_and_suspend_new_sessions'),'BUDGET_CONTROLS');
  exact(plan.retention,RET,'RETENTION_FIELDS');
  const t=plan.retention;
  check(nullable(t.accessHours,v=>n(v,1,168))&&nullable(t.rawDays,v=>n(v,1,30))&&nullable(t.anonymousAggregateDays,v=>n(v,1,365))&&nullable(t.ttlTimestamp,v=>v==='firestore_timestamp')&&nullable(t.recursiveCleanup,v=>v==='verified_descendant_and_join_code_policy')&&t.logRawChoices===false&&t.logTokens===false&&t.retainRealNames===false,'RETENTION_VALUES');
  if(t.accessHours!==null&&t.rawDays!==null)check(t.accessHours<=24*t.rawDays,'ACCESS_AFTER_RAW_DELETE');
  exact(plan.checks,Object.keys(CHECKS),'CHECK_FIELDS');
  for(const [id,role] of Object.entries(CHECKS)){
    const q=plan.checks[id];
    exact(q,['ownerRole','state','evidenceRef','checkedAt'],'CHECK_RECORD_FIELDS');
    check(q.ownerRole===role&&['pending','pass','fail'].includes(q.state),'CHECK_OWNER_STATE');
    check(q.state==='pending'?q.evidenceRef===null&&q.checkedAt===null:reference(q.evidenceRef)&&iso(q.checkedAt),'CHECK_EVIDENCE');
  }
  return plan;
}
export function evaluateStagingPlan(plan,{bundle,events=[],trust=[],sourceHosts=new Set(),releaseProof=null,now=Date.now()}={}){
  validate(plan);check(Number.isFinite(now),'CLOCK_INVALID');
  for(const q of Object.values(plan.checks))if(q.checkedAt!==null)check(Date.parse(q.checkedAt)<=now,'FUTURE_EVIDENCE');
  const checks=[], pendingConfig=[];
  const mark=(scope,code)=>checks.push({scope,code});
  const r=plan.resources,t=plan.retention;
  const requiredRelease=RELEASE;
  for(const k of requiredRelease)if(plan.release[k]===null)pendingConfig.push('release.'+k);
  for(const k of ['projectId','region','baseOrigin','networkScope','credentialMode','hostAuth','guestAuth','maxInstances','requestConcurrency','sessionMinutes','classesPerMonth','monthlyBudgetKrw','budgetAlerts','stopProcedure']){
    if(r[k]===null)pendingConfig.push('resources.'+k);
  }
  if(r.projectIsolationConfirmed!==true)pendingConfig.push('resources.projectIsolationConfirmed');
  for(const k of ['accessHours','rawDays','anonymousAggregateDays','ttlTimestamp','recursiveCleanup'])if(t[k]===null)pendingConfig.push('retention.'+k);
  for(const field of pendingConfig)mark('configuration','MISSING_'+field);
  let pinnedRelease=false;
  if(releaseProof!==null){
    exact(releaseProof,RELEASE,'RELEASE_PROOF_FIELDS');
    check(revision(releaseProof.version)&&digest40(releaseProof.commit)&&digest40(releaseProof.tree),'RELEASE_PROOF_VALUES');
    pinnedRelease=RELEASE.every(k=>releaseProof[k]===plan.release[k]);
  }
  if(!pinnedRelease)mark('release','MATCHED_INDEPENDENT_RELEASE_PROOF_MISSING');
  // Only the separate content approval verifier can classify packs. The
  // operator supplied trust material/log must itself be approved externally.
  let published=[];
  if(bundle)published=publishedCatalog(bundle,events,trust,{sourceHosts});
  if(!published.length)mark('content','NO_VERIFIED_PUBLISHED_PACK');
  const failed=[],pending=[],passed=[];
  for(const [id,q] of Object.entries(plan.checks)){
    if(q.state==='pass')passed.push(id);
    else if(q.state==='fail'){failed.push(id);mark('evidence','FAILED_'+id);}
    else{pending.push(id);mark('evidence','PENDING_'+id);}
  }
  // Permanent blocker in this development release: no managed cloud adapter,
  // no execution action, and no programmatic approval authority.
  mark('runtime','REAL_CLOUD_ADAPTER_NOT_IMPLEMENTED');
  mark('authorization','ACTUAL_DEPLOYMENT_NOT_AUTHORIZED_BY_TOOL');
  const prepared=pendingConfig.length===0&&pinnedRelease&&published.length>0&&pending.length===0&&failed.length===0;
  return {schemaVersion:1,app:plan.app,mode:plan.mode,
    planStatus:prepared?(plan.mode==='synthetic_test'?'SYNTHETIC_REVIEW_READY':'REVIEW_READY_NOT_DEPLOYMENT_AUTHORIZED'):'NOT_READY',
    deploymentStatus:'BLOCKED',deployAllowed:false,networkCalls:0,writes:0,deletes:0,billingActions:0,
    evidenceCounts:{total:Object.keys(CHECKS).length,passed:passed.length,pending:pending.length,failed:failed.length},
    pendingConfig,blockers:checks,verifiedPublishedPackCount:published.length,
    estimate:estimateTraffic(r),
    caution:'Offline shape/evidence-reference and detached signature checks only; references are not authenticated human signoff, prices/quotas/read counts not verified, real deployment prohibited.'};
}
const template=fileURLToPath(new URL('./staging-plan.template.json',import.meta.url));
const catalog=fileURLToPath(new URL('./content-bundle.json',import.meta.url));
function cli(args){
  check(args.length<=5,'USAGE');
  const [planPath=template,bundlePath=catalog,eventPath,trustPath,releasePath]=args;
  check(Boolean(eventPath)===Boolean(trustPath),'EVENT_TRUST_PAIR_REQUIRED');
  const plan=readJsonFile(planPath,256*1024);
  const result=evaluateStagingPlan(plan,{bundle:readJsonFile(bundlePath),events:eventPath?readJsonFile(eventPath):[],trust:trustPath?readJsonFile(trustPath):[],releaseProof:releasePath?readJsonFile(releasePath,4096):null,sourceHosts:allowedHosts(process.env.CONTENT_PUBLIC_SOURCE_HOSTS||'')});
  console.log(JSON.stringify(result,null,2)); // never print plan values, credentials, IDs or contents
  process.exitCode=2; // deliberate nonzero: this tool can NEVER authorize deployment
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{cli(process.argv.slice(2));}catch(e){const code=str(e.code,/^[A-Z_]+$/)?e.code:'VALIDATION_FAILED';console.error('STAGING_PREFLIGHT_FAILED: '+code);process.exitCode=1;}
}
