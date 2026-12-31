/** In-process synthetic session harness. No HTTP/cloud/filesystem, external
 * participants, real authentication, source verification, authorization or deployment.
 * A separately supplied release/evidence-bound catalog is always required.
 */
import {createStagingSessionCatalog} from './staging-session-catalog.mjs';
import {MemoryGame,GameError} from './game.mjs';

const configError=()=>new GameError('STAGING_SESSION_RUNTIME_INVALID','합성 세션 구성과 독립 핀을 확인해 주세요.',400);
const invalid=()=>new GameError('SYNTHETIC_OPERATION_INVALID','합성 세션 요청을 확인해 주세요.',400);
const exactPin=()=>new GameError('EXACT_EVIDENCE_BOUND_PACK_REQUIRED','정확한 콘텐츠 판본과 증빙 해시가 필요합니다.',409);
const noSession=()=>new GameError('SYNTHETIC_SESSION_REQUIRED','먼저 합성 세션을 생성해 주세요.',409);
const safeError=()=>new GameError('SYNTHETIC_RUNTIME_FAILED','합성 세션 작업을 완료하지 못했습니다.',409);
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x)&&[Object.prototype,null].includes(Object.getPrototypeOf(x));
function shapeCopy(x,required,optional=[]){
  try{
    if(!plain(x))return null;
    const keys=Reflect.ownKeys(x),out={};
    if(!required.every(k=>keys.includes(k)))return null;
    for(const k of keys){
      if(typeof k!=='string'||(!required.includes(k)&&!optional.includes(k)))return null;
      const d=Object.getOwnPropertyDescriptor(x,k);
      if(!d?.enumerable||!Object.hasOwn(d,'value'))return null;
      out[k]=d.value;
    }
    return out;
  }catch{return null;}
}
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=x=>typeof x==='string'&&/^[A-Z0-9-]{3,64}$/.test(x);
const roundId=x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x);
const tileId=x=>typeof x==='string'&&/^B[0-9]{2}$/.test(x);
const revision=x=>Number.isSafeInteger(x)&&x>=1;
const commandNames=new Set(['start','close','reveal','next','finish','closePractice','cancel']);
// Existing game errors are fixed messages/codes; normalize unexpected failures.
function gameOp(fn){try{return fn();}catch(e){if(e instanceof GameError)throw e;throw safeError();}}

export function createSyntheticStagingRuntime(options={}){
  // Explicit exact config. No caller-supplied loader, game, clock, host list, or
  // default content source; do not infer independent pins from candidate content.
  const config=shapeCopy(options,['releasePin','evidencePin','input']);
  if(!config||config.releasePin==null||config.evidencePin==null||config.input==null)throw configError();
  const catalog=createStagingSessionCatalog(config);
  const summary=Object.freeze({...structuredClone(catalog.summary),runtimeAvailable:false,deployAllowed:false,releaseExecuted:false,
    inProcessSyntheticSessionAvailable:true,syntheticOnly:true,realParticipantsAllowed:false});
  const owner=Symbol('synthetic-host');
  let game=null,sid=null,selection=null,issuedGuests=0;
  const listPacks=()=>Object.freeze(catalog.listPacks().map(({packId,version,hash,evidenceHash})=>Object.freeze({packId,version,hash,evidenceHash})));
  function active(){
    if(!game||!sid)throw noSession();
    return gameOp(()=>game.get(sid));
  }
  function safeView(actor){
    const state=active();
    const view=structuredClone(gameOp(()=>game.publicState(state,actor)));
    // MemoryGame.publicState carries some nested references (settings, sourceRefs).
    // Clone every view; never expose owner, actor handle, raw pack/session or submission keys.
    // The signed fixture still uses draft content for non-operational testing.
    return {...view,catalogSelection:structuredClone(selection),syntheticOnly:true,realParticipantsAllowed:false,
      approvedForProduction:false,releaseExecuted:false};
  }
  function createSession(input){
    const request=shapeCopy(input,['packId','version','hash','evidenceHash']);
    if(!request||!id(request.packId)||
      !revision(request.version)||!digest(request.hash)||!digest(request.evidenceHash))throw exactPin();
    if(game)throw new GameError('SYNTHETIC_SESSION_ALREADY_CREATED','이 합성 런타임의 세션은 이미 생성되었습니다.',409);
    // Mandatory catalog query; no implicit latest/draft selection, no caller-provided pack.
    const pack=catalog.loadPack(request.packId,request.version,request.hash,request.evidenceHash);
    if(!pack||pack.packId!==request.packId||pack.version!==request.version||pack.status!=='draft')throw exactPin();
    const isolated=new MemoryGame([pack],{maxPlayers:100,maxSessions:1});
    const session=gameOp(()=>isolated.create(owner,{packId:request.packId,packVersion:request.version,roundCount:5,durationSec:30,manualClose:true}));
    selection=Object.freeze({packId:request.packId,version:request.version,hash:request.hash,evidenceHash:request.evidenceHash});
    game=isolated;sid=session.sid;
    return Object.freeze({
      state:()=>safeView(owner),
      command(input){
        const request=shapeCopy(input,['action','expectedRevision'],['roundId']);
        if(!request||!commandNames.has(request.action)||!revision(request.expectedRevision)||
          (request.roundId!==undefined&&!roundId(request.roundId)))throw invalid();
        const s=active();
        // Full five-round rehearsal; don't allow early finish to be mistaken for a complete flow.
        if(request.action==='finish'&&s.roundIndex!==4)throw new GameError('SYNTHETIC_FIVE_ROUNDS_REQUIRED','합성 라운드 다섯 개를 완료해 주세요.',409);
        gameOp(()=>game.command(s,owner,{action:request.action,expectedRevision:request.expectedRevision,...request.roundId!==undefined?{roundId:request.roundId}:{}}));
        return safeView(owner);
      },
    });
  }
  function createGuest(){
    active();
    // Runtime-minted, unforgeable operation capability; no arbitrary name or
    // role input and no actor identifier exposed. Bound the number of handles.
    if(issuedGuests>=100)throw new GameError('SYNTHETIC_GUEST_CAPACITY','합성 참여 한도에 도달했습니다.',429);
    issuedGuests++;
    const actor=Symbol('synthetic-guest');
    let joined=false;
    function participant(){if(!joined)throw new GameError('SYNTHETIC_NOT_JOINED','합성 참가코드로 입장해 주세요.',403);}
    return Object.freeze({
      join(code){
        if(typeof code!=='string'||!/^\d{6}$/.test(code))throw invalid();
        const s=active();
        if(s.code!==code)throw new GameError('SESSION_NOT_FOUND','합성 참가코드를 확인해 주세요.',404);
        gameOp(()=>game.join(code,actor));joined=true;
        return safeView(actor);
      },
      state(){participant();return safeView(actor);},
      submit(rid,input){
        participant();
        const request=shapeCopy(input,['type','tileId','idempotencyKey']);
        if(!roundId(rid)||!request||
          !['pass','select'].includes(request.type)||
          typeof request.idempotencyKey!=='string'||!/^[A-Za-z0-9_-]{8,100}$/.test(request.idempotencyKey)||
          (request.type==='pass'?request.tileId!==null:!tileId(request.tileId)))throw invalid();
        const receipt=gameOp(()=>game.submit(active(),rid,actor,{type:request.type,tileId:request.tileId,idempotencyKey:request.idempotencyKey}));
        return {status:'accepted',roundId:rid,type:receipt.type,tileId:receipt.tileId,receivedAt:receipt.receivedAt};
      },
      practice(id){
        participant();if(!tileId(id))throw invalid();
        return {tileId:gameOp(()=>game.practice(active(),actor,id))};
      },
    });
  }
  return Object.freeze({summary,listPacks,createSession,createGuest});
}
