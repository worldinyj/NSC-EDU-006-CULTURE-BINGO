import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { timingSafeEqual, createHash, randomUUID, randomInt } from 'node:crypto';
import {SnapshotStore} from './snapshot-store.mjs';
import {encodeJoinQr} from './qr-encoder.mjs';
import {MemoryGame,GameError,token,publicReportOf} from './game.mjs';
import {assertLoopbackHostPort,initEmulatorAdmin} from './firebase-emulator-guard.mjs';
import {createFirebaseAuthVerifier} from './firebase-auth-adapter.mjs';
import {FirestoreGameRepository} from './firestore-repository.mjs';
import {allowedHosts, newestDraftPacks, readJsonFile} from './content-review.mjs';
import {createContentWorkbench, CONTENT_WORKBENCH_MAX_BYTES} from './content-workbench.mjs';
import {reviseCandidateArchive} from './content-candidate-revision.mjs';
import {buildReviewQueue} from './content-review-queue.mjs';
import {isSyntheticPreviewBoundary} from './synthetic-preview-boundary.mjs';
import {ROUND_DURATION_DEFAULT_SEC} from './round-settings.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=here;
// Optional staged archive is a local-only development input. Approval ledger
// verification is offline; there is intentionally still no production mode.
export function loadPacks({bundlePath=process.env.CONTENT_BUNDLE_PATH||resolve(root,'content-bundle.json'),sourceHosts=allowedHosts(process.env.CONTENT_PUBLIC_SOURCE_HOSTS||'')}={}){
 const packs=newestDraftPacks(readJsonFile(bundlePath),{sourceHosts});
 if(!packs.length)throw Error('No validated draft content packs.');
 return packs;
}
const equal=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
const send=(res,status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj));};
const err=(code,msg,status=400)=>{throw new GameError(code,msg,status);};
async function body(req,maxBytes=8192){if(!String(req.headers['content-type']??'').startsWith('application/json'))err('INVALID_REQUEST','JSON 요청 필요',415);let n=0,parts=[];for await(const part of req){n+=part.length;if(n>maxBytes)err('TOO_LARGE','요청이 너무 큽니다.',413);parts.push(part);}try{const out=JSON.parse(Buffer.concat(parts));if(!out||Array.isArray(out)||typeof out!=='object')throw Error();return out;}catch{err('INVALID_JSON','JSON 형식 오류');}}
const staticFiles=new Map([['/','index.html'],['/join','index.html'],['/host','index.html'],['/projector','index.html'],['/legacy','legacy.html'],['/app.js','app.js'],['/styles.css','styles.css'],['/client/app.js','dist/app.js'],['/client/firebase-auth.js','dist/firebase-auth.js']]);
for(const pose of ['welcome','explain','thinking','celebrate','reflection','encouraging','world-props']) staticFiles.set('/mascot/'+pose+'.webp','assets/mascot/'+pose+'.webp');
function buildCsp(frameAncestors,authEmulatorUrl){
 const fa=typeof frameAncestors==='string'&&/^frame-ancestors [A-Za-z0-9' .:\/\-*]+;?$/.test(frameAncestors.trim())?frameAncestors.trim().replace(/;$/,''):"frame-ancestors 'none'";
 return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' "+(authEmulatorUrl||"")+"; object-src 'none'; base-uri 'none'; "+fa;
}
export function createServer({hostKey=token(),baseUrl='http://127.0.0.1:3000',clock=Date.now,packs=loadPacks(),maxPlayers=100,dataFile=null,previewDemoMode=false,frameAncestors=process.env.CSP_HEADER_VALUE,qrEncoder=encodeJoinQr,emulatorAdapter=null,contentWorkbench=null,contentRevision=null,contentReviewQueue=null,syntheticIapBoundary=null}={}){
 const base=new URL(baseUrl);if(!['http:','https:'].includes(base.protocol)||base.username||base.password||base.pathname!=='/'||base.search||base.hash)throw Error('PUBLIC_BASE_URL must be a base http(s) URL');
 if(syntheticIapBoundary!==null){
  if(!isSyntheticPreviewBoundary(syntheticIapBoundary)||previewDemoMode!==true||dataFile!==null||emulatorAdapter!==null||contentWorkbench!==null||contentRevision!==null||contentReviewQueue!==null||base.protocol!=='http:'||base.hostname!=='127.0.0.1'||process.env.NODE_ENV==='production'||process.env.K_SERVICE)throw Error('SYNTHETIC_PREVIEW_CONFIGURATION_DENIED');
  const bundled=loadPacks({bundlePath:resolve(root,'content-bundle.json'),sourceHosts:new Set()});
  if(JSON.stringify(packs)!==JSON.stringify(bundled)||bundled.some(p=>p.sourceType!=='user_guidelines_fictional_example'))throw Error('SYNTHETIC_PREVIEW_CONTENT_DENIED');
  packs=bundled; // Detached canonical fictional packs only.
 }
 const authEmulatorUrl=emulatorAdapter?.authEmulatorHost?'http://'+assertLoopbackHostPort(emulatorAdapter.authEmulatorHost,'FIREBASE_AUTH_EMULATOR_HOST'):null;
 const csp=buildCsp(frameAncestors,authEmulatorUrl);
 const loopback=x=>['127.0.0.1','::1','::ffff:127.0.0.1','localhost','[::1]'].includes(x);
 const workbenchEnabled=Boolean(contentWorkbench&&!previewDemoMode&&!emulatorAdapter&&base.protocol==='http:'&&loopback(base.hostname));
 function workbenchLocal(req){try{const host=new URL('http://'+req.headers.host);return workbenchEnabled&&loopback(server.address()?.address)&&loopback(req.socket.remoteAddress)&&loopback(host.hostname)&&!host.username&&!host.password&&host.pathname==='/'&&!host.search&&!host.hash&&(!req.headers.origin||req.headers.origin===host.origin);}catch{return false;}}
 const game=new MemoryGame(packs,{clock,maxPlayers}),auth=new Map(),limits=new Map(),qrCache=new Map();
 const previewGame=previewDemoMode?new MemoryGame(packs,{clock,maxPlayers:20,ttlMs:2*60*60*1000,maxSessions:10}):null;
 const previewAuth=previewDemoMode?new Map():null;
 const store=dataFile?new SnapshotStore(dataFile):null;let storageFailed=false;
 try{const saved=store?.read();if(saved){game.sessions=saved.sessions;game.codes=saved.codes;for(const [hash,a] of saved.auth)auth.set(hash,a);}}catch(e){store?.close();throw e;}
 const hashToken=t=>createHash('sha256').update(t).digest('hex');
 function persist(){if(!store)return;try{store.save({sessions:game.sessions,codes:game.codes,auth});}catch(e){storageFailed=true;console.error('Local snapshot write failed; server locked until restart.',e.code||'storage');err('STORAGE_UNAVAILABLE','저장에 실패했습니다. 서버를 재시작하기 전에는 진행할 수 없습니다.',503);}}
 const reply=(res,status,obj)=>{persist();send(res,status,obj);};
 const issue=role=>{if(auth.size>=3000)err('AUTH_CAPACITY','인증 세션 한도',429);const t=token();auth.set(hashToken(t),{role,actor:role==='host'?'local-instructor':randomUUID(),exp:clock()+4*60*60*1000});return t;};
 // Projector capability: read-only, bound to one session, at most 3 live per session.
 const issueProjector=s=>{const live=[...auth].filter(([,a])=>a.role==='projector'&&a.sid===s.sid).sort((x,y)=>x[1].exp-y[1].exp);while(live.length>=3)auth.delete(live.shift()[0]);if(auth.size>=3000)err('AUTH_CAPACITY','인증 세션 한도',429);const t=token(),exp=Math.min(s.expiresAt,clock()+4*60*60*1000);auth.set(hashToken(t),{role:'projector',actor:'projector-'+randomUUID(),sid:s.sid,exp});return {projectorToken:t,expiresAt:exp};};
 // Short 6-digit pairing codes (single use, 10 min) so a projector joins without a long link.
 const pairCodes=new Map(),previewProjectors=new Map();
 const issuePairCode=(kind,sid,extra={})=>{const now=clock();for(const [c,p] of pairCodes)if(p.exp<=now||(p.kind===kind&&p.sid===sid))pairCodes.delete(c);if(pairCodes.size>=1000)err('AUTH_CAPACITY','연결 코드 한도',429);let code;do{code=String(randomInt(0,1000000)).padStart(6,'0');}while(pairCodes.has(code));const exp=now+10*60*1000;pairCodes.set(code,{kind,sid,exp,...extra});return {pairCode:code,pairExpiresAt:exp};};
 const takePairCode=(kind,code)=>{if(!/^\d{6}$/.test(String(code??'')))err('INVALID_CODE','6자리 연결 코드를 입력해 주세요.',400);const p=pairCodes.get(code);if(!p||p.kind!==kind||p.exp<=clock()){err('PAIR_CODE_INVALID','연결 코드가 맞지 않거나 만료되었어요. 강사 화면의 새 코드를 확인해 주세요.',404);}pairCodes.delete(code);return p;};
 const issuePreviewProjector=(sid,owner,subjectBinding)=>{const now=clock();const live=[...previewProjectors].filter(([,a])=>a.sid===sid&&a.exp>now).sort((x,y)=>x[1].exp-y[1].exp);while(live.length>=3)previewProjectors.delete(live.shift()[0]);if(previewProjectors.size>=200)err('AUTH_CAPACITY','미리보기 프로젝터 한도',429);const t=token(),exp=now+2*60*60*1000;previewProjectors.set(hashToken(t),{sid,owner,...(subjectBinding?{subjectBinding}:{}),exp});return {projectorToken:t,expiresAt:exp};};
 const revokeProjectors=sid=>{let n=0;for(const [h,a] of auth)if(a.role==='projector'&&a.sid===sid){auth.delete(h);n++;}for(const [c,p] of pairCodes)if(p.kind==='local'&&p.sid===sid)pairCodes.delete(c);return n;};
 const issuePreview=subjectBinding=>{if(previewAuth.size>=200)err('AUTH_CAPACITY','미리보기 세션 한도',429);const t=token();previewAuth.set(hashToken(t),{role:'preview_demo',...(subjectBinding?{subjectBinding}:{}),owner:'preview-host-'+randomUUID(),guest:'preview-guest-'+randomUUID(),bots:Array.from({length:5},()=>'preview-bot-'+randomUUID()),exp:clock()+2*60*60*1000});return t;};
 function clean(){const previous=auth.size+game.sessions.size;for(const [t,a] of auth)if(a.exp<=clock())auth.delete(t);for(const [k,a] of limits)if(a.until<=clock())limits.delete(k);game.cleanup();for(const k of qrCache.keys())if(!game.sessions.has(k.split(':')[0]))qrCache.delete(k);for(const [c,p] of pairCodes)if(p.exp<=clock())pairCodes.delete(c);for(const [t,a] of previewProjectors)if(a.exp<=clock())previewProjectors.delete(t);if(previewAuth){for(const [t,a] of previewAuth)if(a.exp<=clock())previewAuth.delete(t);previewGame.cleanup();}if(previous!==auth.size+game.sessions.size)persist();}
 function limit(key,n,windowMs=60000){let x=limits.get(key);const now=clock();if(!x||now>=x.until)x={n:0,until:now+windowMs};if(++x.n>n)err('RATE_LIMITED','잠시 후 다시 시도해 주세요.',429);limits.set(key,x);}
 const getAuth=req=>{const raw=String(req.headers.authorization??'').replace(/^Bearer /,'');if(raw.length>128||!raw)err('UNAUTHENTICATED','인증이 만료되었습니다.',401);const hash=hashToken(raw),a=auth.get(hash);if(!a||a.exp<=clock())err('UNAUTHENTICATED','인증이 만료되었습니다.',401);return {tokenHash:hash,t:a.actor,role:a.role,...(a.role==='projector'?{sid:a.sid}:{})};};
 const getPreviewAuth=(req,subjectBinding)=>{const raw=String(req.headers.authorization??'').replace(/^Bearer /,'');if(raw.length>128||!raw)err('UNAUTHENTICATED','미리보기 세션이 만료되었습니다.',401);const hash=hashToken(raw),a=previewAuth.get(hash);if(!a||a.exp<=clock()||(syntheticIapBoundary&&a.subjectBinding!==subjectBinding))err('UNAUTHENTICATED','미리보기 세션이 만료되었습니다.',401);return {tokenHash:hash,...a};};
 const packMeta=()=>packs.map(p=>({id:p.packId,title:p.title,version:p.version,roundCount:p.rounds.length,audience:p.audience,draft:true,...publicReportOf(p)}));
 const previewPublicState=(s,actor)=>({...previewGame.publicState(s,actor),code:'DEMO00',previewOnly:true,realParticipantsAllowed:false});
 function createPreviewSession(pa,input={}){
  const pack=packs.find(p=>p.packId===(input.packId||packs[0].packId));
  if(pack&&input.packVersion!==undefined&&input.packVersion!==pack.version)err('PACK_VERSION_CHANGED','콘텐츠 판본이 변경되었습니다. 최신 목록을 확인해 주세요.',409);
  for(const old of [...previewGame.sessions.values()])if(old.owner===pa.owner){previewGame.sessions.delete(old.sid);previewGame.codes.delete(old.code);}
  const s=previewGame.create(pa.owner,{packId:input.packId||packs[0].packId,packVersion:input.packVersion,roundCount:input.roundCount??8,durationSec:input.durationSec??ROUND_DURATION_DEFAULT_SEC,manualClose:Boolean(input.manualClose)});
  previewGame.join(s.code,pa.guest);s.players.get(pa.guest).name='미리보기 체험자';
  pa.bots.forEach((bot,i)=>{previewGame.join(s.code,bot);s.players.get(bot).name='모의 참여자 0'+(i+1);});
  return s;
 }
 function simulatePreviewBots(s,rid,pa){
  previewGame.expireRound(s);const r=previewGame.current(s);
  if(s.phase!=='ROUND_OPEN'||!r||r.rid!==rid)err('ROUND_CLOSED','응답 시간이 종료되었습니다.');
  const spec=s.pack.rounds[r.index];let simulated=0;
  pa.bots.forEach((bot,i)=>{
   if(r.submissions.has(bot))return;
   const p=s.players.get(bot);if(!p)return;
   const key='preview-bot-'+rid+'-'+i;
   if(i===4){previewGame.submit(s,rid,bot,{type:'pass',tileId:null,idempotencyKey:key});simulated++;return;}
   const acceptedUnmarked=spec.acceptedTileIds.find(tid=>p.board.includes(tid)&&!p.marked.has(tid));
   const otherUnmarked=p.board.find(tid=>!p.marked.has(tid)&&!spec.acceptedTileIds.includes(tid));
   const anyUnmarked=p.board.find(tid=>!p.marked.has(tid));
   const tileId=i<3?(acceptedUnmarked||anyUnmarked):(otherUnmarked||anyUnmarked);
   if(tileId){previewGame.submit(s,rid,bot,{type:'select',tileId,idempotencyKey:key});simulated++;}
   else{previewGame.submit(s,rid,bot,{type:'pass',tileId:null,idempotencyKey:key});simulated++;}
  });
  return {simulated,submittedCount:r.submissions.size};
 }
 const server=http.createServer(async(req,res)=>{res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=(), payment=(), usb=()');try{
  let syntheticSubject;
  if(syntheticIapBoundary){
   try{syntheticSubject=syntheticIapBoundary.verifyRequest(req,server.address());}catch{err('UNAUTHENTICATED','합성 접근 검증에 실패했습니다.',401);}
   const path=new URL(req.url,'http://local').pathname;
   if(!(req.method==='GET'&&(staticFiles.has(path)||path==='/api/v1/runtime')||path.startsWith('/api/v1/preview/')))err('NOT_FOUND','페이지 없음',404);
  }
  if(storageFailed)err('STORAGE_UNAVAILABLE','서버 저장장치 오류. 재시작 필요.',503);clean();const reqUrl=new URL(req.url,'http://local'),path=reqUrl.pathname,method=req.method,ip=req.socket.remoteAddress??'local';
  if(method==='GET'&&staticFiles.has(path)){let f=staticFiles.get(path),ext=f.split('.').at(-1);if(ext==='webp'){const bytes=readFileSync(resolve(root,f));res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':csp});res.end(bytes);return;}res.writeHead(200,{'Content-Type':({html:'text/html',js:'text/javascript',css:'text/css'})[ext]+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':csp});res.end(readFileSync(resolve(root,f)));return;}
  if(method!=='GET'&&req.headers.origin){let origin;try{origin=new URL(req.headers.origin);}catch{err('ORIGIN','다른 출처 요청 차단',403);}if(origin.origin!==base.origin&&origin.host!==req.headers.host)err('ORIGIN','다른 출처 요청 차단',403);}
  if(path==='/api/v1/runtime'&&method==='GET'){send(res,200,emulatorAdapter?{previewDemoAvailable:Boolean(previewDemoMode),authMode:'firebase_emulator',projectId:emulatorAdapter.projectId,...(authEmulatorUrl?{authEmulatorUrl}:{})}:{previewDemoAvailable:Boolean(previewDemoMode),...(syntheticIapBoundary?{syntheticIapPreviewOnly:true,realParticipantsAllowed:false,approvedForProduction:false}:{}),...(workbenchLocal(req)?{contentWorkbenchAvailable:true,...(typeof contentRevision==='function'?{contentRevisionAvailable:true}:{}),...(contentReviewQueue?{contentReviewQueueAvailable:true}:{})}:{})});return;}
  // Dev-only workbench: no preview/emulator/LAN access, game mutations, write or content activation.
  if(path.startsWith('/api/v1/content-admin/')){
   if(!workbenchLocal(req))err('NOT_FOUND','페이지 없음',404);
   const a=getAuth(req);if(a.role!=='host')err('FORBIDDEN','로컬 개발 강사 권한 필요',403);
   limit('content-workbench:'+a.tokenHash,12,60000);
   if(path==='/api/v1/content-admin/catalog'&&method==='GET'){send(res,200,contentWorkbench.catalog());return;}
   if(path==='/api/v1/content-admin/validate'&&method==='POST'){send(res,200,contentWorkbench.validateCandidate(await body(req,CONTENT_WORKBENCH_MAX_BYTES)));return;}
   if(path==='/api/v1/content-admin/revise'&&method==='POST'&&typeof contentRevision==='function'){send(res,200,contentRevision(await body(req,CONTENT_WORKBENCH_MAX_BYTES)));return;}
   if(path==='/api/v1/content-admin/review-queue'&&contentReviewQueue){
    if(method==='GET'){send(res,200,contentReviewQueue.catalog());return;}
    if(method==='POST'){send(res,200,contentReviewQueue.validateCandidate(await body(req,CONTENT_WORKBENCH_MAX_BYTES)));return;}
   }
   err('NOT_FOUND','경로 없음',404);
  }
  if(path.startsWith('/api/v1/preview/')){
   if(!previewDemoMode)err('NOT_FOUND','페이지 없음',404);
   if(path==='/api/v1/preview/start'&&method==='POST'){limit('preview-start:'+ip,40);const b=await body(req);const t=issuePreview(syntheticSubject);const pa=previewAuth.get(hashToken(t));const s=createPreviewSession(pa,b);send(res,201,{token:t,previewOnly:true,realParticipantsAllowed:false,packs:packMeta(),hostState:previewPublicState(s,pa.owner),playerState:previewPublicState(s,pa.guest)});return;}
   if(path==='/api/v1/preview/projector/pair'&&method==='POST'){limit('preview-projector-pair:'+ip,10);const b=await body(req);const p=takePairCode('preview',b.code);if(syntheticIapBoundary&&p.subjectBinding!==syntheticSubject)err('PAIR_CODE_INVALID','연결 코드가 맞지 않거나 만료되었어요. 강사 화면의 새 코드를 확인해 주세요.',404);previewGame.get(p.sid);send(res,201,{...issuePreviewProjector(p.sid,p.owner,p.subjectBinding),readOnly:true,previewOnly:true});return;}
   if(path==='/api/v1/preview/projector/state'&&method==='GET'){const raw=String(req.headers.authorization??'').replace(/^Bearer /,'');const h=/^[A-Za-z0-9_-]{43}$/.test(raw)?hashToken(raw):'';const pp=previewProjectors.get(h);if(!pp||pp.exp<=clock()||(syntheticIapBoundary&&pp.subjectBinding!==syntheticSubject))err('UNAUTHENTICATED','프로젝터 연결이 끝났어요.',401);limit('preview-projector:'+h,180,60000);const ps=previewGame.get(pp.sid);send(res,200,{...previewGame.projectorState(ps),code:ps.phase==='LOBBY'?'DEMO00':'',previewOnly:true,realParticipantsAllowed:false});return;}
   const pa=getPreviewAuth(req,syntheticSubject);limit('preview-api:'+pa.tokenHash,180,60000);
   if(path==='/api/v1/preview/logout'&&method==='POST'){await body(req);for(const [h,a] of previewProjectors)if(a.owner===pa.owner)previewProjectors.delete(h);for(const [c,p] of pairCodes)if(p.kind==='preview'&&p.owner===pa.owner)pairCodes.delete(c);for(const old of [...previewGame.sessions.values()])if(old.owner===pa.owner){previewGame.sessions.delete(old.sid);previewGame.codes.delete(old.code);}previewAuth.delete(pa.tokenHash);send(res,200,{status:'logged_out'});return;}
   if(path==='/api/v1/preview/sessions'&&method==='POST'){const b=await body(req);const s=createPreviewSession(pa,b);send(res,201,{previewOnly:true,realParticipantsAllowed:false,hostState:previewPublicState(s,pa.owner),playerState:previewPublicState(s,pa.guest)});return;}
   const pm=path.match(/^\/api\/v1\/preview\/sessions\/([a-f0-9-]{36})\/(state|command|practice|projector|projector\/revoke|rounds\/([a-f0-9-]{36})\/(submit|simulate-bots))$/);if(!pm)err('NOT_FOUND','경로 없음',404);
   const ps=previewGame.get(pm[1]);previewGame.owner(ps,pa.owner);const pr=pm[2];
   if(pr==='projector'&&method==='POST'){await body(req);limit('preview-projector-issue:'+ps.sid,20);send(res,201,{...issuePreviewProjector(ps.sid,pa.owner,pa.subjectBinding),...issuePairCode('preview',ps.sid,{owner:pa.owner,...(pa.subjectBinding?{subjectBinding:pa.subjectBinding}:{})}),projectorPath:'/projector',readOnly:true,previewOnly:true});return;}
   if(pr==='projector/revoke'&&method==='POST'){await body(req);let n=0;for(const [h,a] of previewProjectors)if(a.sid===ps.sid){previewProjectors.delete(h);n++;}for(const [c,p] of pairCodes)if(p.kind==='preview'&&p.sid===ps.sid)pairCodes.delete(c);send(res,200,{revoked:n});return;}
   if(pr==='state'&&method==='GET'){const view=reqUrl.searchParams.get('view')==='player'?pa.guest:pa.owner;send(res,200,previewPublicState(ps,view));return;}
   if(pr==='command'&&method==='POST'){const b=await body(req);previewGame.expireRound(ps);previewGame.command(ps,pa.owner,b);send(res,200,{hostState:previewPublicState(ps,pa.owner),playerState:previewPublicState(ps,pa.guest)});return;}
   if(pr==='practice'&&method==='PUT'){const b=await body(req);send(res,200,{tileId:previewGame.practice(ps,pa.guest,b.tileId)});return;}
   if(pm[4]==='submit'&&method==='POST'){const b=await body(req);previewGame.expireRound(ps);const x=previewGame.submit(ps,pm[3],pa.guest,b);send(res,200,{status:'accepted',roundId:pm[3],tileId:x.tileId,type:x.type,receivedAt:x.receivedAt});return;}
   if(pm[4]==='simulate-bots'&&method==='POST'){await body(req);send(res,200,simulatePreviewBots(ps,pm[3],pa));return;}
   err('NOT_FOUND','경로 없음',404);
  }
  if(emulatorAdapter){
   if(!path.startsWith('/api/v1/'))err('NOT_FOUND','페이지 없음',404);
   if(path.startsWith('/api/v1/auth/'))err('EMULATOR_AUTH_REQUIRED','Firebase 에뮬레이터 모드에서는 ID Token 인증을 사용합니다.',409);
   const repo=emulatorAdapter.repo;
   if(path==='/api/v1/projector/pair'&&method==='POST'){limit('projector-pair:'+ip,10);const b=await body(req);if(!/^\d{6}$/.test(String(b.code??'')))err('INVALID_CODE','6자리 연결 코드를 입력해 주세요.',400);const t=token();const out=await repo.redeemProjectorPairCode(hashToken(b.code),hashToken(t));send(res,201,{projectorToken:t,expiresAt:out.expiresAt,readOnly:true});return;}
   if(path.startsWith('/api/v1/projector/')){
    // Read-only projector capability (opaque random token, stored hashed in Firestore), not a Firebase ID token.
    const raw=String(req.headers.authorization??'').replace(/^Bearer /,'');if(!/^[A-Za-z0-9_-]{43}$/.test(raw))err('UNAUTHENTICATED','프로젝터 링크가 만료되었습니다.',401);
    const th=hashToken(raw);limit('projector:'+th,180,60000);const cap=await repo.resolveProjectorCapability(th);
    const st=await repo.getProjectorState(cap.sid);
    if(path==='/api/v1/projector/state'&&method==='GET'){send(res,200,{...st,...(st.phase==='LOBBY'?{joinUrl:new URL('/join?code='+st.code,base).href}:{})});return;}
    if(path==='/api/v1/projector/qr'&&method==='GET'){if(st.phase!=='LOBBY')err('BAD_STATE','참가 QR은 대기실에서만 표시합니다.',409);const fmtParam=reqUrl.searchParams.get('format')||'svg';if(fmtParam!=='svg'&&fmtParam!=='png')err('INVALID_REQUEST','지원하지 않는 QR 형식입니다.',400);let encoded;try{encoded=await qrEncoder(new URL('/join?code='+st.code,base).href,fmtParam);}catch{err('QR_UNAVAILABLE','QR을 만들 수 없습니다. 참가코드를 안내해 주세요.',503);}if(!encoded||!Buffer.isBuffer(encoded.body))err('QR_UNAVAILABLE','QR을 만들 수 없습니다. 참가코드를 안내해 주세요.',503);res.writeHead(200,{'Content-Type':encoded.contentType,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(encoded.headers||{})});res.end(encoded.body);return;}
    err('FORBIDDEN','프로젝터 화면 권한으로는 할 수 없습니다.',403);
   }
   const a=await emulatorAdapter.verifyBearerToken(req);limit('api:'+a.tokenHash,180,60000);
   if(path==='/api/v1/packs'&&method==='GET'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);send(res,200,repo.listPacks());return;}
   if(path==='/api/v1/sessions'&&method==='GET'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);send(res,200,await repo.listHostSessions(a.t));return;}
   if(path==='/api/v1/sessions'&&method==='POST'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);const st=await repo.createSession(a.t,await body(req));send(res,201,{...st,joinUrl:new URL('/join?code='+st.code,base).href});return;}
   if(path==='/api/v1/sessions/join'&&method==='POST'){if(a.role!=='guest')err('FORBIDDEN','교육생 인증 필요',403);limit('join:'+ip,250);const b=await body(req);send(res,200,await repo.joinSession(b.code,a.t));return;}
   const m=path.match(/^\/api\/v1\/sessions\/([a-f0-9-]{36})\/(state|command|practice|qr|projector|projector\/revoke|rounds\/([a-f0-9-]{36})\/submit)$/);if(!m)err('NOT_FOUND','경로 없음',404);
   const sid=m[1],route=m[2];
   if(route==='projector'&&method==='POST'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);await body(req);limit('projector-issue:'+sid,20);const t=token();const out=await repo.issueProjectorCapability(sid,a.t,hashToken(t));let pair;for(let i=0;i<5&&!pair;i++){const code=String(randomInt(0,1000000)).padStart(6,'0');const r=await repo.issueProjectorPairCode(sid,a.t,hashToken(code));if(!r.collision)pair={pairCode:code,pairExpiresAt:r.expiresAt};}if(!pair)err('PAIR_CODE_UNAVAILABLE','연결 코드를 만들지 못했어요. 링크를 이용해 주세요.',503);send(res,201,{projectorToken:t,expiresAt:out.expiresAt,...pair,projectorPath:'/projector',readOnly:true});return;}
   if(route==='projector/revoke'&&method==='POST'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);await body(req);send(res,200,{revoked:await repo.revokeProjectorCapabilities(sid,a.t)});return;}
   if(route==='state'&&method==='GET'){const st=await repo.getPublicState(sid,a.t);send(res,200,{...st,...(st.role==='host'?{joinUrl:new URL('/join?code='+st.code,base).href}:{})});return;}
   if(route==='command'&&method==='POST'){const b=await body(req);send(res,200,await repo.command(sid,a.t,b));return;}
   if(route==='practice'&&method==='PUT'){const b=await body(req);send(res,200,{tileId:await repo.practice(sid,a.t,b.tileId)});return;}
   if(route.endsWith('/submit')&&method==='POST'){const b=await body(req);const x=await repo.submit(sid,m[3],a.t,b);send(res,200,{status:'accepted',roundId:m[3],tileId:x.tileId,type:x.type,receivedAt:x.receivedAt});return;}
   if(route==='qr'&&method==='GET'){const qrInfo=await repo.getSessionForQr(sid,a.t);const fmtParam=reqUrl.searchParams.get('format')||'svg';if(fmtParam!=='svg'&&fmtParam!=='png')err('INVALID_REQUEST','지원하지 않는 QR 형식입니다.',400);const cacheKey='emu:'+qrInfo.sid+':'+fmtParam;let encoded=qrCache.get(cacheKey);if(!encoded){try{encoded=await qrEncoder(new URL('/join?code='+qrInfo.code,base).href,fmtParam);if(!encoded||!Buffer.isBuffer(encoded.body)||encoded.body.length===0)throw Error('EMPTY_QR');qrCache.set(cacheKey,encoded);}catch{err('QR_UNAVAILABLE','QR 생성에 실패했습니다. 참가 링크 또는 코드로 입력해 주세요.',503);}}res.writeHead(200,{'Content-Type':encoded.contentType,'Content-Length':String(encoded.body.length),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(encoded.headers||{})});res.end(encoded.body);return;}
   err('NOT_FOUND','경로 없음',404);
  }
  if(path==='/api/v1/auth/host'&&method==='POST'){limit('host:'+ip,12);const b=await body(req);if(typeof b.key!=='string'||!equal(b.key,hostKey))err('UNAUTHENTICATED','강사 키를 확인해 주세요.',401);reply(res,200,{token:issue('host'),role:'host'});return;}
  if(path==='/api/v1/auth/guest'&&method==='POST'){limit('guest:'+ip,250);await body(req);reply(res,200,{token:issue('guest'),role:'guest'});return;}
  if(path==='/api/v1/projector/pair'&&method==='POST'){limit('projector-pair:'+ip,10);const b=await body(req);const p=takePairCode('local',b.code);const ps=game.get(p.sid);reply(res,201,{...issueProjector(ps),readOnly:true});return;}
  if(!path.startsWith('/api/v1/'))err('NOT_FOUND','페이지 없음',404);
  const a=getAuth(req);limit('api:'+a.tokenHash,180,60000);
  if(path==='/api/v1/auth/logout'&&method==='POST'){await body(req);auth.delete(a.tokenHash);reply(res,200,{status:'logged_out'});return;}
  if(a.role==='projector'){
   // A projector token reads the projector view and lobby QR of its one session, nothing else.
   const ps=game.get(a.sid);
   if(path==='/api/v1/projector/state'&&method==='GET'){send(res,200,{...game.projectorState(ps),...(ps.phase==='LOBBY'?{joinUrl:new URL('/join?code='+ps.code,base).href}:{})});return;}
   if(path==='/api/v1/projector/qr'&&method==='GET'){if(ps.phase!=='LOBBY')err('BAD_STATE','참가 QR은 대기실에서만 표시합니다.',409);const fmtParam=reqUrl.searchParams.get('format')||'svg';if(fmtParam!=='svg'&&fmtParam!=='png')err('INVALID_REQUEST','지원하지 않는 QR 형식입니다.',400);const cacheKey=ps.sid+':'+fmtParam;let encoded=qrCache.get(cacheKey);if(!encoded){try{encoded=await qrEncoder(new URL('/join?code='+ps.code,base).href,fmtParam);}catch{err('QR_UNAVAILABLE','QR을 만들 수 없습니다. 참가코드를 안내해 주세요.',503);}if(!encoded||!Buffer.isBuffer(encoded.body))err('QR_UNAVAILABLE','QR을 만들 수 없습니다. 참가코드를 안내해 주세요.',503);qrCache.set(cacheKey,encoded);}res.writeHead(200,{'Content-Type':encoded.contentType,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(encoded.headers||{})});res.end(encoded.body);return;}
   err('FORBIDDEN','프로젝터 화면 권한으로는 할 수 없습니다.',403);
  }
  if(path==='/api/v1/packs'&&method==='GET'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);send(res,200,packMeta());return;}
  if(path==='/api/v1/sessions'&&method==='GET'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);const list=[...game.sessions.values()].filter(s=>s.owner===a.t&&s.phase!=='CANCELLED').map(s=>({sid:s.sid,code:s.code,title:s.pack.title,phase:s.phase,participants:s.players.size,createdAt:s.createdAt})).sort((a,b)=>b.createdAt-a.createdAt);send(res,200,list);return;}
  if(path==='/api/v1/sessions'&&method==='POST'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);const s=game.create(a.t,await body(req));reply(res,201,{...game.publicState(s,a.t),joinUrl:new URL('/join?code='+s.code,base).href});return;}
  if(path==='/api/v1/sessions/join'&&method==='POST'){if(a.role!=='guest')err('FORBIDDEN','교육생 인증 필요',403);limit('join:'+ip,250);const b=await body(req);if(!/^\d{6}$/.test(b.code??''))err('INVALID_CODE','6자리 코드를 입력해 주세요.');const s=game.join(b.code,a.t);reply(res,200,game.publicState(s,a.t));return;}
  const m=path.match(/^\/api\/v1\/sessions\/([a-f0-9-]{36})\/(state|command|practice|qr|projector|projector\/revoke|rounds\/([a-f0-9-]{36})\/submit)$/);if(!m)err('NOT_FOUND','경로 없음',404);
  const previousRevision=game.sessions.get(m[1])?.revision;const s=game.get(m[1]);if(previousRevision!==s.revision)persist();let route=m[2];
  if(route==='state'&&method==='GET'){send(res,200,{...game.publicState(s,a.t),...(s.owner===a.t?{joinUrl:new URL('/join?code='+s.code,base).href}:{})});return;}
  if(route==='command'&&method==='POST'){const b=await body(req);const rev=s.revision;game.expireRound(s);if(rev!==s.revision)persist();game.command(s,a.t,b);reply(res,200,game.publicState(s,a.t));return;}
  if(route==='practice'&&method==='PUT'){const b=await body(req);reply(res,200,{tileId:game.practice(s,a.t,b.tileId)});return;}
  if(route==='projector'&&method==='POST'){game.owner(s,a.t);await body(req);limit('projector:'+s.sid,20);reply(res,201,{...issueProjector(s),...issuePairCode('local',s.sid),projectorPath:'/projector',readOnly:true});return;}
  if(route==='projector/revoke'&&method==='POST'){game.owner(s,a.t);await body(req);reply(res,200,{revoked:revokeProjectors(s.sid)});return;}
  if(route.endsWith('/submit')&&method==='POST'){const b=await body(req);const rev=s.revision;game.expireRound(s);if(rev!==s.revision)persist();const x=game.submit(s,m[3],a.t,b);reply(res,200,{status:'accepted',roundId:m[3],tileId:x.tileId,type:x.type,receivedAt:x.receivedAt});return;}
  if(route==='qr'&&method==='GET'){game.owner(s,a.t);const fmtParam=reqUrl.searchParams.get('format')||'svg';if(fmtParam!=='svg'&&fmtParam!=='png')err('INVALID_REQUEST','지원하지 않는 QR 형식입니다.',400);const cacheKey=s.sid+':'+fmtParam;let encoded=qrCache.get(cacheKey);if(!encoded){try{encoded=await qrEncoder(new URL('/join?code='+s.code,base).href,fmtParam);if(!encoded||!Buffer.isBuffer(encoded.body)||encoded.body.length===0)throw Error('EMPTY_QR');qrCache.set(cacheKey,encoded);}catch{err('QR_UNAVAILABLE','QR 생성에 실패했습니다. 참가 링크 또는 코드로 입력해 주세요.',503);}}res.writeHead(200,{'Content-Type':encoded.contentType,'Content-Length':String(encoded.body.length),'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(encoded.headers||{})});res.end(encoded.body);return;}
  err('NOT_FOUND','경로 없음',404);
 }catch(e){if(res.headersSent){res.end();return;}send(res,e instanceof GameError?e.status:500,{error:{code:e instanceof GameError?e.code:'INTERNAL',message:e instanceof GameError?e.message:'서버 오류. 잠시 후 다시 확인해 주세요.'},serverNow:clock()});}});
 server.on('close',()=>{store?.close();emulatorAdapter?.close?.();});
 return {server,game,hostKey};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const emulatorMode=process.env.FIREBASE_EMULATOR_MODE==='1';
 if(!emulatorMode&&process.env.LOCAL_DEMO!=='1'){console.error('LOCAL_DEMO=1 또는 FIREBASE_EMULATOR_MODE=1 지정 필요. 운영 환경에 사용하지 마세요.');process.exit(1);}
 const host=process.env.HOST||'127.0.0.1';if(!['127.0.0.1','localhost','::1'].includes(host)&&process.env.LOCAL_DEMO_ALLOW_LAN!=='1'){console.error('LAN 사용은 LOCAL_DEMO_ALLOW_LAN=1 명시 필요.');process.exit(1);}
 const port=Number(process.env.PORT||3000);if(!Number.isInteger(port)||port<1||port>65535)throw Error('PORT');
 if(!['127.0.0.1','localhost','::1'].includes(host)&&!process.env.PUBLIC_BASE_URL)throw Error('LAN requires PUBLIC_BASE_URL');
 if(emulatorMode){
  if(!['127.0.0.1','localhost','::1'].includes(host))throw Error('Firebase emulator mode requires loopback HOST');
  const admin=initEmulatorAdmin({env:process.env,requireAuth:true,requireFirestore:true});
  const packs=loadPacks();
  const repo=new FirestoreGameRepository({db:admin.db,packs});
  const verifyBearerToken=createFirebaseAuthVerifier({auth:admin.auth,isInstructorAllowed:uid=>repo.isInstructorAllowed(uid)});
  const emulatorAdapter={projectId:admin.config.projectId,authEmulatorHost:admin.config.authEmulatorHost,verifyBearerToken,repo,close:()=>admin.close().catch(()=>{})};
  const {server}=createServer({baseUrl:process.env.PUBLIC_BASE_URL||('http://127.0.0.1:'+port),packs,dataFile:null,previewDemoMode:false,emulatorAdapter});
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>process.exit(0)));
  server.listen(port,host,()=>console.log('FIREBASE EMULATOR MODE '+host+':'+port+' (project='+admin.config.projectId+', auth='+admin.config.authEmulatorHost+', firestore='+admin.config.firestoreEmulatorHost+')'));
 }else{
  const previewDemoMode=process.env.PREVIEW_DEMO_MODE==='1';
  const hasExplicitHostKey=Boolean(process.env.HOST_KEY);
  // Explicit loopback-only development workbench. The local host key is not a real reviewer credential.
  const workbenchRequested=process.env.CONTENT_WORKBENCH_LOCAL==='1';
  const workbenchBase=new URL(process.env.PUBLIC_BASE_URL||('http://127.0.0.1:'+port));
  const workbenchBundle=workbenchRequested&&!previewDemoMode&&['127.0.0.1','localhost','::1'].includes(host)&&workbenchBase.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(workbenchBase.hostname)
   ?readJsonFile(process.env.CONTENT_BUNDLE_PATH||resolve(root,'content-bundle.json')):null;
  const workbenchSourceHosts=workbenchBundle?allowedHosts(process.env.CONTENT_PUBLIC_SOURCE_HOSTS||''):new Set();
  const workbench=workbenchBundle?createContentWorkbench({bundle:workbenchBundle,sourceHosts:workbenchSourceHosts}):null;
  const queue=workbench?{
   catalog:()=>buildReviewQueue({bundle:workbenchBundle,evidence:[],events:[],trust:[]},{sourceHosts:workbenchSourceHosts}),
   validateCandidate:input=>buildReviewQueue(input,{sourceHosts:workbenchSourceHosts})
  }:null;
  const {server,hostKey}=createServer({hostKey:process.env.HOST_KEY||token(),baseUrl:process.env.PUBLIC_BASE_URL||('http://127.0.0.1:'+port),dataFile:process.env.DATA_FILE||resolve(root,'data/local.state.json'),previewDemoMode,contentWorkbench:workbench,contentRevision:workbench?(input=>reviseCandidateArchive(input,{sourceHosts:workbenchSourceHosts})):null,contentReviewQueue:queue});
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>process.exit(0)));
  server.listen(port,host,()=>{
   if(previewDemoMode)console.log('LOCAL DEMO '+host+':'+port+' (PREVIEW_DEMO_MODE=1 · 모의 데이터 미리보기 전용 활성 · 실제 강사 로그인은 HOST_KEY 환경변수 사용)');
   else if(hasExplicitHostKey)console.log('LOCAL DEMO '+host+':'+port+'\n강사 키: HOST_KEY 환경변수 사용');
   else console.log('LOCAL DEMO '+host+':'+port+'\n강사 키 (로컬 시연 전용): '+hostKey);
  });
 }
}
