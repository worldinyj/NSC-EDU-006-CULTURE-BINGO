/** Single-process local snapshot store. Atomic replacement after successful fsync.
 * Never use this store as a distributed database or commit its data directory. */
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
const pack=(x)=>JSON.stringify(x,(_,v)=>v instanceof Map?{$type:'Map',items:[...v]}:v instanceof Set?{$type:'Set',items:[...v]}:v);
const unpack=s=>JSON.parse(s,(_,v)=>v?.$type==='Map'?new Map(v.items):v?.$type==='Set'?new Set(v.items):v);
export class SnapshotStore{
 constructor(file){this.file=path.resolve(file);this.dir=path.dirname(this.file);this.lock=this.file+'.lock';this.fd=null;
 fs.mkdirSync(this.dir,{recursive:true,mode:0o700});this.acquire();}
 acquire(){try{this.fd=fs.openSync(this.lock,'wx',0o600);}catch(e){if(e.code!=='EEXIST')throw e;let old;try{old=JSON.parse(fs.readFileSync(this.lock,'utf8'));}catch{throw Error('Snapshot lock exists; stop other server and inspect lock file.');}
 let alive=true;try{process.kill(old.pid,0);}catch(e){if(e.code==='ESRCH')alive=false;else throw Error('Another process may own snapshot lock.');}if(alive)throw Error('Snapshot already in use by another server.');fs.unlinkSync(this.lock);this.fd=fs.openSync(this.lock,'wx',0o600);}
 fs.writeFileSync(this.fd,JSON.stringify({pid:process.pid,startedAt:Date.now()}));fs.fsyncSync(this.fd);}
 read(){if(!fs.existsSync(this.file))return null;const value=unpack(fs.readFileSync(this.file,'utf8'));if(value.version!==1||!(value.sessions instanceof Map)||!(value.codes instanceof Map)||!(value.auth instanceof Map))throw Error('Unsupported/corrupt snapshot; refusing to overwrite.');
 for(const [sid,s] of value.sessions){if(s.sid!==sid||!(s.players instanceof Map)||!Array.isArray(s.rounds)||!s.pack||typeof s.expiresAt!=='number'||s.rounds.some(r=>!(r.submissions instanceof Map))||[...s.players.values()].some(p=>!(p.marked instanceof Set)))throw Error('Corrupt snapshot session');}
 return value;}
 save(snapshot){const temp=this.file+'.tmp-'+randomUUID();let f;
 try{f=fs.openSync(temp,'wx',0o600);fs.writeFileSync(f,pack({version:1,...snapshot}));fs.fsyncSync(f);fs.closeSync(f);f=undefined;fs.renameSync(temp,this.file);
 // Rename is atomic on the same filesystem. Directory sync may be unsupported on some hosts.
 try{const d=fs.openSync(this.dir,'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}}catch(e){if(!['EINVAL','ENOTSUP','EISDIR','EPERM'].includes(e.code))throw e;}
 }finally{if(f!==undefined)fs.closeSync(f);try{fs.unlinkSync(temp);}catch(e){if(e.code!=='ENOENT')throw e;}}}
 close(){if(this.fd!==null){fs.closeSync(this.fd);this.fd=null;try{fs.unlinkSync(this.lock);}catch(e){if(e.code!=='ENOENT')throw e;}}}
}
