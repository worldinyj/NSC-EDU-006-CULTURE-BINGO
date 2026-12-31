import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, dirname } from 'node:path';
import { timingSafeEqual, createHash, randomUUID } from 'node:crypto';
import {SnapshotStore} from './snapshot-store.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {MemoryGame,GameError,token,validatePack} from './game.mjs';
const here=dirname(fileURLToPath(import.meta.url)),root=here;
const read=p=>JSON.parse(readFileSync(resolve(root,p),'utf8'));
export function loadPacks(){const {framework,behaviors,packs}=read('content-bundle.json');return packs.map(p=>validatePack(p,framework,behaviors));}
const equal=(a,b)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&timingSafeEqual(x,y);};
const send=(res,status,obj)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj));};
const err=(code,msg,status=400)=>{throw new GameError(code,msg,status);};
async function body(req){if(!String(req.headers['content-type']??'').startsWith('application/json'))err('INVALID_REQUEST','JSON 요청 필요',415);let n=0,parts=[];for await(const part of req){n+=part.length;if(n>8192)err('TOO_LARGE','요청이 너무 큽니다.',413);parts.push(part);}try{const out=JSON.parse(Buffer.concat(parts));if(!out||Array.isArray(out)||typeof out!=='object')throw Error();return out;}catch{err('INVALID_JSON','JSON 형식 오류');}}
const qr=promisify(execFile);
const staticFiles=new Map([['/','index.html'],['/join','index.html'],['/host','index.html'],['/projector','index.html'],['/app.js','app.js'],['/styles.css','styles.css']]);
export function createServer({hostKey=token(),baseUrl='http://127.0.0.1:3000',clock=Date.now,packs=loadPacks(),maxPlayers=100,dataFile=null}={}){
 const base=new URL(baseUrl);if(!['http:','https:'].includes(base.protocol)||base.username||base.password||base.pathname!=='/'||base.search||base.hash)throw Error('PUBLIC_BASE_URL must be a base http(s) URL');
 const game=new MemoryGame(packs,{clock,maxPlayers}),auth=new Map(),limits=new Map(),qrCache=new Map();
 const store=dataFile?new SnapshotStore(dataFile):null;let storageFailed=false;
 try{const saved=store?.read();if(saved){game.sessions=saved.sessions;game.codes=saved.codes;for(const [hash,a] of saved.auth)auth.set(hash,a);}}catch(e){store?.close();throw e;}
 const hashToken=t=>createHash('sha256').update(t).digest('hex');
 function persist(){if(!store)return;try{store.save({sessions:game.sessions,codes:game.codes,auth});}catch(e){storageFailed=true;console.error('Local snapshot write failed; server locked until restart.',e.code||'storage');err('STORAGE_UNAVAILABLE','저장에 실패했습니다. 서버를 재시작하기 전에는 진행할 수 없습니다.',503);}}
 const reply=(res,status,obj)=>{persist();send(res,status,obj);};
 const issue=role=>{if(auth.size>=3000)err('AUTH_CAPACITY','인증 세션 한도',429);const t=token();auth.set(hashToken(t),{role,actor:role==='host'?'local-instructor':randomUUID(),exp:clock()+4*60*60*1000});return t;};
 function clean(){const previous=auth.size+game.sessions.size;for(const [t,a] of auth)if(a.exp<=clock())auth.delete(t);for(const [k,a] of limits)if(a.until<=clock())limits.delete(k);game.cleanup();for(const k of qrCache.keys())if(!game.sessions.has(k))qrCache.delete(k);if(previous!==auth.size+game.sessions.size)persist();}
 function limit(key,n,windowMs=60000){let x=limits.get(key);const now=clock();if(!x||now>=x.until)x={n:0,until:now+windowMs};if(++x.n>n)err('RATE_LIMITED','잠시 후 다시 시도해 주세요.',429);limits.set(key,x);}
 const getAuth=req=>{const raw=String(req.headers.authorization??'').replace(/^Bearer /,'');if(raw.length>128||!raw)err('UNAUTHENTICATED','인증이 만료되었습니다.',401);const hash=hashToken(raw),a=auth.get(hash);if(!a||a.exp<=clock())err('UNAUTHENTICATED','인증이 만료되었습니다.',401);return {tokenHash:hash,t:a.actor,role:a.role};};
 const server=http.createServer(async(req,res)=>{try{
  if(storageFailed)err('STORAGE_UNAVAILABLE','서버 저장장치 오류. 재시작 필요.',503);clean();const path=new URL(req.url,'http://local').pathname,method=req.method,ip=req.socket.remoteAddress??'local';
  if(method==='GET'&&staticFiles.has(path)){let f=staticFiles.get(path),ext=f.split('.').at(-1);res.writeHead(200,{'Content-Type':({html:'text/html',js:'text/javascript',css:'text/css'})[ext]+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"});res.end(readFileSync(resolve(root,f)));return;}
  if(method!=='GET'&&req.headers.origin){const origin=new URL(req.headers.origin);if(origin.origin!==base.origin&&origin.host!==req.headers.host)err('ORIGIN','다른 출처 요청 차단',403);}
  if(path==='/api/v1/auth/host'&&method==='POST'){limit('host:'+ip,12);const b=await body(req);if(typeof b.key!=='string'||!equal(b.key,hostKey))err('UNAUTHENTICATED','강사 키를 확인해 주세요.',401);reply(res,200,{token:issue('host'),role:'host'});return;}
  if(path==='/api/v1/auth/guest'&&method==='POST'){limit('guest:'+ip,250);await body(req);reply(res,200,{token:issue('guest'),role:'guest'});return;}
  if(!path.startsWith('/api/v1/'))err('NOT_FOUND','페이지 없음',404);
  const a=getAuth(req);limit('api:'+a.tokenHash,180,60000);
  if(path==='/api/v1/auth/logout'&&method==='POST'){await body(req);auth.delete(a.tokenHash);reply(res,200,{status:'logged_out'});return;}
  if(path==='/api/v1/packs'&&method==='GET'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);send(res,200,packs.map(p=>({id:p.packId,title:p.title,version:p.version,roundCount:p.rounds.length,audience:p.audience,draft:true})));return;}
  if(path==='/api/v1/sessions'&&method==='GET'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);const list=[...game.sessions.values()].filter(s=>s.owner===a.t&&s.phase!=='CANCELLED').map(s=>({sid:s.sid,code:s.code,title:s.pack.title,phase:s.phase,participants:s.players.size,createdAt:s.createdAt})).sort((a,b)=>b.createdAt-a.createdAt);send(res,200,list);return;}
  if(path==='/api/v1/sessions'&&method==='POST'){if(a.role!=='host')err('FORBIDDEN','강사 권한 필요',403);const s=game.create(a.t,await body(req));reply(res,201,{...game.publicState(s,a.t),joinUrl:new URL('/join?code='+s.code,base).href});return;}
  if(path==='/api/v1/sessions/join'&&method==='POST'){if(a.role!=='guest')err('FORBIDDEN','교육생 인증 필요',403);limit('join:'+ip,250);const b=await body(req);if(!/^\d{6}$/.test(b.code??''))err('INVALID_CODE','6자리 코드를 입력해 주세요.');const s=game.join(b.code,a.t);reply(res,200,game.publicState(s,a.t));return;}
  const m=path.match(/^\/api\/v1\/sessions\/([a-f0-9-]{36})\/(state|command|practice|qr|rounds\/([a-f0-9-]{36})\/submit)$/);if(!m)err('NOT_FOUND','경로 없음',404);
  const previousRevision=game.sessions.get(m[1])?.revision;const s=game.get(m[1]);if(previousRevision!==s.revision)persist();let route=m[2];
  if(route==='state'&&method==='GET'){send(res,200,{...game.publicState(s,a.t),...(s.owner===a.t?{joinUrl:new URL('/join?code='+s.code,base).href}:{})});return;}
  if(route==='command'&&method==='POST'){const b=await body(req);const rev=s.revision;game.expireRound(s);if(rev!==s.revision)persist();game.command(s,a.t,b);reply(res,200,game.publicState(s,a.t));return;}
  if(route==='practice'&&method==='PUT'){const b=await body(req);reply(res,200,{tileId:game.practice(s,a.t,b.tileId)});return;}
  if(route.endsWith('/submit')&&method==='POST'){const b=await body(req);const rev=s.revision;game.expireRound(s);if(rev!==s.revision)persist();const x=game.submit(s,m[3],a.t,b);reply(res,200,{status:'accepted',roundId:m[3],tileId:x.tileId,type:x.type,receivedAt:x.receivedAt});return;}
  if(route==='qr'&&method==='GET'){game.owner(s,a.t);let svg=qrCache.get(s.sid);if(!svg){try{const opt=await qr(process.env.PYTHON_BIN||'python3',[resolve(root,'qr.py'),new URL('/join?code='+s.code,base).href],{timeout:5000,maxBuffer:1024*1024});svg=opt.stdout;qrCache.set(s.sid,svg);}catch{err('QR_UNAVAILABLE','QR 라이브러리가 없습니다. 참가 링크 또는 코드로 입력해 주세요.',503);}}res.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(svg);return;}
  err('NOT_FOUND','경로 없음',404);
 }catch(e){if(res.headersSent){res.end();return;}send(res,e instanceof GameError?e.status:500,{error:{code:e instanceof GameError?e.code:'INTERNAL',message:e instanceof GameError?e.message:'서버 오류. 잠시 후 다시 확인해 주세요.'},serverNow:clock()});}});
 server.on('close',()=>store?.close());
 return {server,game,hostKey};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 if(process.env.LOCAL_DEMO!=='1'){console.error('LOCAL_DEMO=1 지정 필요. 운영 환경에 사용하지 마세요.');process.exit(1);}
 const host=process.env.HOST||'127.0.0.1';if(!['127.0.0.1','localhost','::1'].includes(host)&&process.env.LOCAL_DEMO_ALLOW_LAN!=='1'){console.error('LAN 사용은 LOCAL_DEMO_ALLOW_LAN=1 명시 필요.');process.exit(1);}
 const port=Number(process.env.PORT||3000);if(!Number.isInteger(port)||port<1||port>65535)throw Error('PORT');
 if(!['127.0.0.1','localhost','::1'].includes(host)&&!process.env.PUBLIC_BASE_URL)throw Error('LAN requires PUBLIC_BASE_URL');
 const {server,hostKey}=createServer({hostKey:process.env.HOST_KEY||token(),baseUrl:process.env.PUBLIC_BASE_URL||('http://127.0.0.1:'+port),dataFile:process.env.DATA_FILE||resolve(root,'data/local.state.json')});
 for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>process.exit(0)));
 server.listen(port,host,()=>console.log('LOCAL DEMO '+host+':'+port+'\n강사 키 (로컬 시연 전용): '+hostKey));
}
