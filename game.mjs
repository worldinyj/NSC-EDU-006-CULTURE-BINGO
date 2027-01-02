import {randomInt,randomUUID,randomBytes,createHash} from 'node:crypto';
import {ROUND_DURATION_DEFAULT_SEC,ROUND_DURATION_MIN_SEC,ROUND_DURATION_MAX_SEC} from './round-settings.mjs';
export const LINES=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
export const bingoLines=(board,marks)=>LINES.map((indices,index)=>({indices,index})).filter(x=>x.indices.every(i=>marks.has(board[i]))).map(x=>x.index);
export function shuffle(ids){const a=[...ids];for(let i=a.length-1;i>0;i--){let j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}return a;}
export class GameError extends Error{constructor(code,message,status=409){super(message);this.code=code;this.status=status;}}
const fail=(code,msg,status)=>{throw new GameError(code,msg,status);};
export const id=()=>randomUUID();
export const token=()=>randomBytes(32).toString('base64url');
export const keyHash=(v)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const publicTile=t=>({id:t.id,label:t.label});
function validInt(v,min,max){return Number.isInteger(v)&&v>=min&&v<=max;}
// One classroom-wide, immutable, disclosure-gated snapshot. Input is one
// choice per authenticated participant, never a sequence of their actions.
// No small rows, hidden subtotal, nonresponse count or timestamps are exported.
export function buildPracticeSummary(pack,choices,rosterCount){
 const allowed=new Set(pack.tiles.map(t=>t.id)),counts=new Map();
 for(const tileId of choices){if(allowed.has(tileId))counts.set(tileId,(counts.get(tileId)??0)+1);}
 const total=[...counts.values()].reduce((a,b)=>a+b,0);
 const nonresponse=rosterCount-total;
 if(total<10||counts.size<2||[...counts.values()].some(n=>n<3)||nonresponse<0||(nonresponse>0&&nonresponse<3)){
  return {kind:'withheld'};
 }
 return {kind:'distribution',rows:pack.tiles.filter(t=>counts.has(t.id)).map(t=>({tileId:t.id,label:t.label,count:counts.get(t.id)}))};
}

// Round reveal distribution (learner, host and projector views) uses the same
// small-group rule as the practice summary: hide the whole distribution unless
// at least 10 tile selections, at least 2 distinct tiles, every tile row >= 3
// and a pass row that is either 0 or >= 3. Only the submitted total stays
// visible, because the live "n/N submitted" counter already shows it.
const ENDED_PHASES=new Set(['FINISHED','CANCELLED']);
export const ROUND_DISCLOSURE_MIN_SELECTIONS=10,ROUND_DISCLOSURE_MIN_ROWS=2,ROUND_DISCLOSURE_MIN_ROW=3;
export function discloseRoundAggregate(a){
 const counts=Object.entries(a?.counts||{}).filter(([,n])=>Number.isInteger(n)&&n>0);
 const selected=counts.reduce((x,[,n])=>x+n,0),pass=Number.isInteger(a?.pass)?a.pass:0;
 if(selected<ROUND_DISCLOSURE_MIN_SELECTIONS||counts.length<ROUND_DISCLOSURE_MIN_ROWS||counts.some(([,n])=>n<ROUND_DISCLOSURE_MIN_ROW)||(pass>0&&pass<ROUND_DISCLOSURE_MIN_ROW))return {submitted:a?.submitted??0,privacySuppressed:true};
 return {submitted:a.submitted,pass,absent:a.absent,counts:Object.fromEntries(counts),suppressed:false};
}
export function validatePack(pack,framework,behaviors){
 const check=(x,m)=>{if(!x)throw new Error('Pack invalid: '+m);};
 const pids=new Set(framework.principles.map(p=>p.id));const attrs=new Map(framework.principles.flatMap(p=>p.attributes.map(a=>[a.id,p.id])));const bmap=new Map(behaviors.behaviors.map(b=>[b.id,b]));
 check(pids.size===10&&attrs.size===40,'framework');check(pack.schemaVersion==='1.0'&&pack.version>=1&&pack.status==='draft','local draft');
 check(typeof pack.title==='string'&&pack.title.length<=100,'title');check(Array.isArray(pack.audience)&&pack.audience.length>=1,'audience');
 check(Array.isArray(pack.tiles)&&pack.tiles.length===9,'9 tiles');check(Array.isArray(pack.rounds)&&pack.rounds.length>=5&&pack.rounds.length<=12,'round count');
 const ts=new Map(pack.tiles.map(t=>[t.id,t]));check(ts.size===9&&new Set(pack.tiles.map(t=>t.label)).size===9,'unique tiles');
 for(const t of pack.tiles){check(/^B\d{2}$/.test(t.id)&&typeof t.label==='string'&&t.label.length>0&&t.label.length<=50,'tile');check(Array.isArray(t.principleRefs)&&t.principleRefs.length>0&&t.principleRefs.every(p=>pids.has(p)),'principles');
 check(Array.isArray(t.attributeRefs)&&t.attributeRefs.every(a=>t.principleRefs.includes(attrs.get(a))),'attrs');check(Array.isArray(t.behaviorRefs)&&t.behaviorRefs.every(b=>bmap.has(b)&&t.principleRefs.includes(bmap.get(b).principleId)&&(pack.audience.includes('all')||pack.audience.includes(bmap.get(b).role))),'behavior');check(t.attributeRefs.length+t.behaviorRefs.length>0&&t.sourceRef&&t.reviewStatus==='draft','source');}
 check(new Set(pack.rounds.map(r=>r.id)).size===pack.rounds.length,'round ids');const reached=new Set();
 for(const r of pack.rounds){check(/^R\d{2}$/.test(r.id)&&r.scenarioType==='fictional'&&typeof r.scenario==='string'&&r.scenario.length>0&&r.scenario.length<=240&&typeof r.explanation==='string'&&r.explanation.length<=600&&r.reviewStatus==='draft','scenario');
 check(Array.isArray(r.acceptedTileIds)&&r.acceptedTileIds.length>0&&new Set(r.acceptedTileIds).size===r.acceptedTileIds.length&&r.acceptedTileIds.every(t=>ts.has(t)),'accepted');
 const refs=new Set(r.acceptedTileIds.flatMap(t=>[...ts.get(t).attributeRefs,...ts.get(t).behaviorRefs]));check(Array.isArray(r.sourceRefs)&&r.sourceRefs.length===refs.size&&r.sourceRefs.every(x=>refs.has(x)),'round source');r.acceptedTileIds.forEach(t=>reached.add(t));}
 check(reached.size===9,'all tiles reachable');return pack;
}
// Public report provenance for OPIS-derived rounds (title + management number only).
// Packs built from public incident reports are labelled as such instead of "가상 팩".
export const publicReportOf=p=>p&&p.sourceType==='opis_derived'?{publicReport:true}:{};
export const publicSourcesOf=spec=>Array.isArray(spec.opisSources)&&spec.opisSources.length?{publicSources:spec.opisSources.map(q=>({eventId:q.eventId,documentTitle:q.documentTitle}))}:{};
export class MemoryGame{
 constructor(packs,{clock=Date.now,maxPlayers=100,ttlMs=4*60*60*1000,maxSessions=20}={}){this.clock=clock;this.packs=new Map(packs.map(p=>[p.packId,p]));this.sessions=new Map();this.codes=new Map();this.maxPlayers=maxPlayers;this.ttlMs=ttlMs;this.maxSessions=maxSessions;}
 // Ended (finished or cancelled) sessions no longer hold one of the live places. They stay readable for
 // the practice debrief and export until their normal expiry, but the oldest ones are released once
 // ended sessions alone would exceed the live limit, so a busy training day cannot fill the server.
 releaseEnded(){const ended=[...this.sessions.values()].filter(x=>ENDED_PHASES.has(x.phase)).sort((a,b)=>a.expiresAt-b.expiresAt);while(ended.length>this.maxSessions){const s=ended.shift();this.sessions.delete(s.sid);this.codes.delete(s.code);}}
 cleanup(){for(const s of this.sessions.values()){if(this.clock()>=s.expiresAt){this.sessions.delete(s.sid);this.codes.delete(s.code);}}}
 get(sid){this.cleanup();const s=this.sessions.get(sid);if(!s)fail('SESSION_NOT_FOUND','세션이 없거나 만료되었습니다.',404);this.expireRound(s);return s;}
 create(owner,{packId,packVersion,roundCount=8,durationSec=ROUND_DURATION_DEFAULT_SEC,manualClose=false}={}){this.cleanup();this.releaseEnded();if([...this.sessions.values()].filter(x=>!ENDED_PHASES.has(x.phase)).length>=this.maxSessions)fail('CAPACITY','세션 한도 도달',429);const pack=this.packs.get(packId);if(pack&&packVersion!==undefined&&packVersion!==pack.version)fail('PACK_VERSION_CHANGED','콘텐츠 판본이 변경되었습니다. 최신 목록을 확인해 주세요.');if(!pack||!validInt(roundCount,5,pack.rounds.length)||!validInt(durationSec,ROUND_DURATION_MIN_SEC,ROUND_DURATION_MAX_SEC)||typeof manualClose!=='boolean')fail('BAD_SETTINGS','팩 또는 설정 오류',400);
 let code;do{code=String(randomInt(100000,1000000));}while(this.codes.has(code));const now=this.clock();
 const s={sid:id(),code,owner,pack:structuredClone(pack),packHash:keyHash(pack),settings:{roundCount,durationSec,manualClose},phase:'LOBBY',revision:1,players:new Map(),rounds:[],roundIndex:-1,createdAt:now,expiresAt:now+this.ttlMs};
 this.sessions.set(s.sid,s);this.codes.set(code,s.sid);return s;}
 join(code,guest){const sid=this.codes.get(code);if(!sid)fail('SESSION_NOT_FOUND','참가코드를 확인해 주세요.',404);const s=this.get(sid);if(s.players.has(guest))return s;if(s.phase!=='LOBBY')fail('JOIN_CLOSED','이미 시작되었습니다. 다음 세션을 이용해 주세요.');if(s.players.size>=this.maxPlayers)fail('SESSION_FULL','정원이 찼습니다.');s.players.set(guest,{name:'초록별 '+String(s.players.size+1).padStart(2,'0'),board:shuffle(s.pack.tiles.map(t=>t.id)),marked:new Set(),practice:null});return s;}
 owner(s,actor){if(s.owner!==actor)fail('FORBIDDEN','강사 권한이 필요합니다.',403);}
 participant(s,actor){const p=s.players.get(actor);if(!p)fail('NOT_MEMBER','참가코드로 입장해 주세요.',403);return p;}
 open(s){s.roundIndex++;const now=this.clock(),r={rid:id(),index:s.roundIndex,openedAt:now,deadlineAt:s.settings.manualClose?null:now+s.settings.durationSec*1000,submissions:new Map(),aggregate:null,closedAt:null,revealedAt:null};s.rounds.push(r);s.phase='ROUND_OPEN';s.revision++;}
 current(s){return s.rounds.at(-1);}
 expireRound(s){const r=this.current(s);if(s.phase==='ROUND_OPEN'&&r.deadlineAt!==null&&this.clock()>=r.deadlineAt)this.close(s);}
 close(s){if(s.phase!=='ROUND_OPEN')return;const r=this.current(s);r.closedAt=this.clock();s.phase='ROUND_CLOSED';s.revision++;
 const spec=s.pack.rounds[r.index];let recognized=0,pass=0,selected=0;const counts={};
 for(const x of r.submissions.values()){if(x.type==='pass'){pass++;continue;}selected++;counts[x.tileId]=(counts[x.tileId]??0)+1;if(spec.acceptedTileIds.includes(x.tileId))recognized++;}
 r.aggregate={roster:s.players.size,submitted:r.submissions.size,selected,pass,absent:s.players.size-r.submissions.size,recognized,counts};}
 reveal(s){const r=this.current(s),spec=s.pack.rounds[r.index];for(const [actor,x] of r.submissions){if(x.type==='select'&&spec.acceptedTileIds.includes(x.tileId))s.players.get(actor).marked.add(x.tileId);}
 r.revealedAt=this.clock();s.phase='ROUND_REVEALED';s.revision++;}
 command(s,actor,input){this.owner(s,actor);if(input?.action==='closePractice'&&s.phase==='FINISHED'&&s.practiceSummary!=null){if(input.roundId&&input.roundId!==this.current(s)?.rid)fail('STATE_CONFLICT','라운드가 변경되었습니다.');return;}if(!input||input.expectedRevision!==s.revision)fail('STATE_CONFLICT','게임 상태가 변경되었습니다. 새로고침해 주세요.');const {action}=input;const r=this.current(s);
 if(input.roundId&&input.roundId!==r?.rid)fail('STATE_CONFLICT','라운드가 변경되었습니다.');
 if(action==='start'&&s.phase==='LOBBY'){if(!s.players.size)fail('NO_PLAYERS','참가자가 필요합니다.');this.open(s);}
 else if(action==='extend'&&s.phase==='ROUND_OPEN'&&r.deadlineAt!==null){let sec=input.seconds??5;if(!validInt(sec,1,60))fail('BAD_SETTINGS','연장시간 오류',400);r.deadlineAt=Math.min(r.deadlineAt+sec*1000,this.clock()+60000);s.revision++;}
 else if(action==='close'&&s.phase==='ROUND_OPEN')this.close(s);
 else if(action==='reveal'&&s.phase==='ROUND_CLOSED')this.reveal(s);
 else if(action==='next'&&s.phase==='ROUND_REVEALED'&&s.roundIndex+1<s.settings.roundCount)this.open(s);
 else if(action==='finish'&&s.phase==='ROUND_REVEALED'){s.phase='FINISHED';s.finishedAt=this.clock();s.revision++;}
 else if(action==='closePractice'&&s.phase==='FINISHED'){s.practiceSummary=buildPracticeSummary(s.pack,[...s.players.values()].map(p=>p.practice),s.players.size);s.revision++;}
 else if(action==='cancel'&&!['FINISHED','CANCELLED'].includes(s.phase)){s.phase='CANCELLED';s.cancelledAt=this.clock();s.revision++;}
 else fail('BAD_STATE','현재 단계에서는 이 조작을 할 수 없습니다.');
 }
 submit(s,rid,actor,input){const p=this.participant(s,actor),r=s.rounds.find(x=>x.rid===rid);if(!r)fail('ROUND_NOT_FOUND','라운드 없음',404);if(!input||!['pass','select'].includes(input.type)||typeof input.idempotencyKey!=='string'||input.idempotencyKey.length<8||input.idempotencyKey.length>100)fail('INVALID_REQUEST','요청 형식 오류',400);
 const tileId=input.type==='select'?input.tileId:null;if(input.type==='pass'&&input.tileId!=null)fail('INVALID_REQUEST','패스에 타일을 지정할 수 없습니다.',400);
 const old=r.submissions.get(actor);if(old){if(old.key===input.idempotencyKey&&old.type===input.type&&old.tileId===tileId)return old;fail('ALREADY_SUBMITTED','이미 제출되었습니다.');}
 if(s.phase!=='ROUND_OPEN'||r!==this.current(s)||(r.deadlineAt!==null&&this.clock()>=r.deadlineAt))fail('ROUND_CLOSED','응답 시간이 종료되었습니다.');
 if(input.type==='select'&&(!p.board.includes(tileId)||p.marked.has(tileId)))fail('INVALID_TILE','선택할 수 없는 칸입니다.',400);
 const x={key:input.idempotencyKey,type:input.type,tileId,receivedAt:this.clock()};r.submissions.set(actor,x);return x;}
 practice(s,actor,tileId){const p=this.participant(s,actor);if(s.phase!=='FINISHED'||!p.board.includes(tileId))fail('BAD_STATE','게임 종료 후 행동을 선택할 수 있습니다.');if(s.practiceSummary!=null)fail('PRACTICE_CLOSED','실천 선택이 마감되었습니다.');p.practice=tileId;return tileId;}
 publicState(s,actor){const host=s.owner===actor,p=s.players.get(actor);if(!host&&!p)fail('FORBIDDEN','참여 세션이 아닙니다.',403);const r=this.current(s),spec=r?s.pack.rounds[r.index]:null,unlocked=r?.revealedAt!==null&&r?.revealedAt!==undefined&&['ROUND_REVEALED','FINISHED'].includes(s.phase);
 const out={sid:s.sid,role:host?'host':'guest',code:s.code,phase:s.phase,revision:s.revision,serverNow:this.clock(),pack:{id:s.pack.packId,title:s.pack.title,version:s.pack.version,draft:true,...publicReportOf(s.pack)},settings:s.settings,participants:s.players.size,round:r?{rid:r.rid,index:r.index+1,deadlineAt:r.deadlineAt,scenario:spec.scenario,submittedCount:r.submissions.size}:null};
 if(s.phase==='FINISHED'){out.practiceCollection=s.practiceSummary!=null?'closed':'open';if(host&&s.practiceSummary!=null)out.practiceSummary=structuredClone(s.practiceSummary);}
 if(unlocked){const a=r.aggregate;out.round.reveal={accepted:spec.acceptedTileIds.map(t=>s.pack.tiles.find(x=>x.id===t)).map(t=>({id:t.id,label:t.label,principleRefs:t.principleRefs,attributeRefs:t.attributeRefs,sourceRef:t.sourceRef})),explanation:spec.explanation,sourceRefs:spec.sourceRefs,...publicSourcesOf(spec),aggregate:discloseRoundAggregate(a),bingoParticipants:s.players.size>=3?[...s.players.values()].filter(p=>bingoLines(p.board,p.marked).length).length:null};}
 if(p){const receipt=r?.submissions.get(actor);out.me={name:p.name,board:p.board.map(t=>publicTile(s.pack.tiles.find(x=>x.id===t))),marked:[...p.marked],lines:bingoLines(p.board,p.marked),practice:p.practice,receipt:receipt?{type:receipt.type,tileId:receipt.tileId,receivedAt:receipt.receivedAt}:null};if(unlocked&&receipt)out.me.recognized=receipt.type==='select'&&spec.acceptedTileIds.includes(receipt.tileId);}
 return out;}
}
// Projector view: a separate, read-only allowlist for the classroom screen. It
// carries no player names, boards, receipts, raw submissions, owner/actor ids,
// tokens or the session id, and no answer before the instructor reveals it.
// The join code is shown only while the lobby is open (it is meant to be seen).
MemoryGame.prototype.projectorState=function(s){
 const r=this.current(s),spec=r?s.pack.rounds[r.index]:null,unlocked=Boolean(r&&r.revealedAt!==null&&r.revealedAt!==undefined&&['ROUND_REVEALED','FINISHED'].includes(s.phase));
 const out={sid:'projector',role:'projector',code:s.phase==='LOBBY'?s.code:'',phase:s.phase,revision:s.revision,serverNow:this.clock(),pack:{id:s.pack.packId,title:s.pack.title,version:s.pack.version,draft:true,...publicReportOf(s.pack)},settings:{roundCount:s.settings.roundCount,durationSec:s.settings.durationSec,manualClose:s.settings.manualClose},participants:s.players.size,round:r?{rid:'round-'+(r.index+1),index:r.index+1,deadlineAt:r.deadlineAt,scenario:spec.scenario,submittedCount:r.submissions.size}:null};
 if(unlocked){out.round.reveal={accepted:spec.acceptedTileIds.map(t=>s.pack.tiles.find(x=>x.id===t)).map(t=>({id:t.id,label:t.label,principleRefs:t.principleRefs,attributeRefs:t.attributeRefs})),explanation:spec.explanation,sourceRefs:spec.sourceRefs,...publicSourcesOf(spec),aggregate:discloseRoundAggregate(r.aggregate),bingoParticipants:s.players.size>=3?[...s.players.values()].filter(p=>bingoLines(p.board,p.marked).length).length:null};}
 if(s.phase==='FINISHED'){out.practiceCollection=s.practiceSummary!=null?'closed':'open';if(s.practiceSummary!=null)out.practiceSummary=structuredClone(s.practiceSummary);}
 return out;
};
