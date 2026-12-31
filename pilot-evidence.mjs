// Offline schema/gate evaluator. It verifies declarations, not the authenticity of attendance,
// device readings, or approvals. Never authorizes deployment or makes network calls.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SCHEMA_VERSION = 1;
export const CHECKS = Object.freeze([
  'iosCameraQr', 'androidCameraQr', 'joinCodeFallback', 'classroomWifi',
  'wifiLossReconnect', 'cellularFallback', 'sameBoardAndReceipt',
  'hostProjectorFlow', 'fiveRoundsAndTimeLimit', 'lateDuplicateRejected',
  'noAnswerBeforeReveal', 'noGuestPrivateLeak', 'smallGroupWithheld', 'debriefClose',
  'touchTargetsAndLandscape', 'keyboardAndFocus', 'voiceOver', 'talkBack',
  'zoomAndReducedMotion', 'failureStopAndRecovery', 'aggregateOnlyEvidence',
]);
export const APPROVALS = Object.freeze([
  'pilotAuthorization', 'networkAndCostAuthorization', 'volunteerConsent',
  'contentExpertReview', 'securityAndPrivacyReview', 'retentionAndDeletionReview',
  'facilitatorAcceptance', 'independentEvidenceReview', 'releaseAuthorization',
]);
const STAGES = Object.freeze([
  { id: 'small', min: 5, max: 10 },
  { id: 'classroom', min: 30, max: 30 },
  { id: 'scale', min: 100, max: 100 },
]);
const RESULTS = ['not_run','unknown','pass','fail'];
const APPROVAL_VALUES = ['pending','approved','denied','unknown'];
const DEVICE_KEYS = ['iosPhones','androidPhones','hostComputer','projectorDisplay'];
const NETWORK_KEYS = ['classroomWifi','cellularFallback','controlledDisconnect'];
const METRIC_KEYS = ['roundsCompleted','successfulJoins','verifiedReconnects','verifiedReceipts','responseSamples','p95ResponseMs'];
const own = (obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
const obj = value=>value!==null && typeof value==='object' && !Array.isArray(value);
const int = value=>Number.isSafeInteger(value) && value>=0;
const stageAuthorization = ['pilotAuthorization','networkAndCostAuthorization','volunteerConsent'];

export function validatePilotEvidence(record) {
  const errors=[];
  const blockers=[];
  const invalid=(p,msg)=>errors.push(`${p}: ${msg}`);
  function exactKeys(value, expected, p) {
    if(!obj(value)){invalid(p,'object required');return false;}
    // Do not echo unknown key names: they themselves may contain private text.
    for(const key of expected) if(!own(value,key)) invalid(`${p}.${key}`,'required');
    if(Object.keys(value).some(key=>!expected.includes(key))) invalid(p,'unexpected field (not allowed)');
    return true;
  }
  function enumFields(value, keys, allowed, p) {
    if(!exactKeys(value,keys,p))return;
    for(const key of keys) if(!allowed.includes(value[key])) invalid(`${p}.${key}`,'unrecognized status');
  }
  if(!exactKeys(record,['schemaVersion','evidenceKind','dataClass','buildCommit','approvals','stages'],'record'))
    return {valid:false,goEligible:false,decision:'NO_GO',errors,blockers};
  if(record.schemaVersion!==SCHEMA_VERSION) invalid('schemaVersion','unsupported');
  if(!['unverified','synthetic','physical_attested'].includes(record.evidenceKind)) invalid('evidenceKind','unrecognized classification');
  if(!['fictional_only','real_or_unknown'].includes(record.dataClass)) invalid('dataClass','unrecognized classification');
  if(record.buildCommit!==null && (typeof record.buildCommit!=='string'||!/^[a-f0-9]{40}$/.test(record.buildCommit))) invalid('buildCommit','full lowercase Git commit SHA or null required');
  enumFields(record.approvals, APPROVALS, APPROVAL_VALUES, 'approvals');
  if(record.evidenceKind!=='physical_attested') blockers.push('Physical pilot evidence not attested; simulated/unverified records cannot qualify.');
  if(record.dataClass!=='fictional_only') blockers.push('Only fictional classroom data is within this pilot scope.');
  if(record.buildCommit===null) blockers.push('Exact tested build unidentified.');
  if(obj(record.approvals)) {
    for(const code of APPROVALS) if(record.approvals[code]!=='approved') blockers.push(`Approval not attested: ${code}`);
  }
  if(!Array.isArray(record.stages)||record.stages.length!==STAGES.length) invalid('stages','exactly three ordered stage records required');
  else {
    let priorCompleted=false;
    let priorDate=null;
    record.stages.forEach((stage,i)=>{
      const spec=STAGES[i],p=`stages[${i}]`;
      if(!exactKeys(stage,['id','status','stageAuthorized','date','participants','devices','network','metrics','checks'],p))return;
      if(stage.id!==spec.id) invalid(`${p}.id`,'unexpected stage/order');
      if(!['not_run','aborted','completed'].includes(stage.status))invalid(`${p}.status`,'unrecognized status');
      if(!APPROVAL_VALUES.includes(stage.stageAuthorized))invalid(`${p}.stageAuthorized`,'unrecognized approval');
      if(stage.date!==null && (typeof stage.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(stage.date)||Number.isNaN(Date.parse(stage.date+'T00:00:00Z'))||new Date(stage.date+'T00:00:00Z').toISOString().slice(0,10)!==stage.date)) invalid(`${p}.date`,'calendar date or null required');
      if(!int(stage.participants)||stage.participants>spec.max)invalid(`${p}.participants`,'invalid participant count');
      if(exactKeys(stage.devices,DEVICE_KEYS,`${p}.devices`))for(const key of DEVICE_KEYS)if(!int(stage.devices[key]))invalid(`${p}.devices.${key}`,'nonnegative integer required');
      enumFields(stage.network,NETWORK_KEYS,RESULTS,`${p}.network`);
      if(exactKeys(stage.metrics,METRIC_KEYS,`${p}.metrics`))for(const key of METRIC_KEYS){
        const value=stage.metrics[key];
        if(key==='p95ResponseMs') {if(value!==null&&(!int(value)||value===0))invalid(`${p}.metrics.${key}`,'positive integer milliseconds or null required');}
        else if(!int(value))invalid(`${p}.metrics.${key}`,'nonnegative integer required');
      }
      enumFields(stage.checks,CHECKS,RESULTS,`${p}.checks`);
      if(stage.status==='not_run'){
        if(stage.date!==null||stage.participants!==0||
          (obj(stage.devices)&&DEVICE_KEYS.some(key=>stage.devices[key]!==0))||
          (obj(stage.metrics)&&METRIC_KEYS.some(key=>stage.metrics[key]!== (key==='p95ResponseMs'?null:0)))||
          (obj(stage.network)&&NETWORK_KEYS.some(key=>!['not_run','unknown'].includes(stage.network[key])))||
          (obj(stage.checks)&&CHECKS.some(key=>!['not_run','unknown'].includes(stage.checks[key]))))
          invalid(p,'not_run cannot include alleged execution evidence');
      }
      if(stage.status==='completed'||stage.status==='aborted'){
        if(stage.date===null) invalid(`${p}.date`,'execution date required');
        if(stage.stageAuthorized!=='approved'||stageAuthorization.some(code=>record.approvals?.[code]!=='approved'))
          blockers.push(`${spec.id}: pilot authorization/consent not attested`);
        if(i>0&&!priorCompleted) blockers.push(`${spec.id}: previous stage did not satisfy its gate`);
        if(priorDate!==null&&typeof stage.date==='string'&&stage.date<priorDate) blockers.push(`${spec.id}: stage date precedes previous stage`);
        if(typeof stage.date==='string') priorDate=stage.date;
      }
      if(stage.status!=='completed') blockers.push(`${spec.id}: physical stage not completed`);
      if(stage.stageAuthorized!=='approved') blockers.push(`${spec.id}: stage authorization not attested`);
      if(stage.participants<spec.min) blockers.push(`${spec.id}: participant target not met`);
      if(obj(stage.devices)){
        const d=stage.devices;
        if(d.iosPhones+d.androidPhones!==stage.participants) blockers.push(`${spec.id}: device totals do not equal participants`);
        if(!(d.iosPhones>=1&&d.androidPhones>=1&&d.hostComputer>=1&&d.projectorDisplay>=1)) blockers.push(`${spec.id}: required physical devices missing`);
      }
      if(obj(stage.network))for(const key of NETWORK_KEYS)if(stage.network[key]!=='pass')blockers.push(`${spec.id}: network gate ${key} not passed`);
      if(obj(stage.metrics)){
        const m=stage.metrics;
        if(m.roundsCompleted>5||m.successfulJoins>stage.participants||m.verifiedReconnects>stage.participants||m.verifiedReceipts>stage.participants*5) invalid(`${p}.metrics`,'counts exceed pilot scope');
        if(m.roundsCompleted!==5||m.successfulJoins!==stage.participants||m.verifiedReconnects<2||
          m.verifiedReceipts!==stage.participants*5||m.responseSamples<stage.participants*5||
          !int(m.p95ResponseMs)||m.p95ResponseMs<=0||m.p95ResponseMs>2000)
          blockers.push(`${spec.id}: aggregate timing/completeness threshold not met`);
      }
      if(obj(stage.checks))for(const code of CHECKS)if(stage.checks[code]!=='pass')blockers.push(`${spec.id}: check not passed: ${code}`);
      // Subsequent stage requires the current stage, not just its completion flag.
      priorCompleted=stage.status==='completed' && !errors.some(e=>e.startsWith(p)) &&
        !blockers.some(b=>b.startsWith(spec.id+':'));
    });
  }
  const goEligible=errors.length===0&&blockers.length===0;
  return {valid:errors.length===0,goEligible,decision:goEligible?'ELIGIBLE_FOR_HUMAN_GO_REVIEW':'NO_GO',errors,blockers};
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const file=process.argv[2];
  if(!file||process.argv.length!==3){
    console.error('Usage: node pilot-evidence.mjs <evidence.json>');
    process.exitCode=2;
  }else{
    try {
      const result=validatePilotEvidence(JSON.parse(fs.readFileSync(file,'utf8')));
      console.log(JSON.stringify(result,null,2));
      process.exitCode=result.valid?(result.goEligible?0:1):2;
    } catch {
      // Neither parser messages nor input path/content are printed to avoid leaking private input.
      console.error('Cannot read or parse evidence record.');
      process.exitCode=2;
    }
  }
}
