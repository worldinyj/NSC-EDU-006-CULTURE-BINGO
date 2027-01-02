/** Offline asset contract; proves file identity and format, not artistic approval. */
import {readFileSync,openSync,fstatSync,closeSync,constants} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=new URL('../assets/mascot/',import.meta.url);
export const POSES=Object.freeze(['welcome','thinking','explain','celebrate','reflection','encouraging']);
const fail=()=>{throw new Error('COMMON_CHARACTER_ASSET_CONTRACT_INVALID');};
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const validHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export function verifyCharacterAssets(dir=fileURLToPath(root)){
 const manifest=JSON.parse(readFileSync(resolve(dir,'manifest.json'),'utf8'));
 if(!exact(manifest,['schemaVersion','identityStatus','characterId','masterAssetSha256','poses','worldProps'])||manifest.schemaVersion!==1||typeof manifest.characterId!=='string'||!/^[a-z0-9][a-z0-9-]{1,63}$/.test(manifest.characterId)||!Array.isArray(manifest.poses)||manifest.poses.length!==POSES.length)fail();
 if(manifest.identityStatus==='reference-pending'){if(manifest.masterAssetSha256!==null)fail();}else if(manifest.identityStatus==='reference-pinned'){if(!validHash(manifest.masterAssetSha256))fail();}else fail();
 const hashes=new Set();
 const props=manifest.worldProps;
 if(!exact(props,['file','sha256'])||props.file!=='world-props.webp'||!validHash(props.sha256))fail();
 const all=[...manifest.poses,{...props,pose:'world-props'}];
 const names=[...POSES,'world-props'];
 for(let i=0;i<names.length;i++){
  const p=all[i],pose=names[i];if(!exact(p,['pose','file','sha256'])||p.pose!==pose||p.file!==pose+'.webp'||!validHash(p.sha256)||hashes.has(p.sha256))fail();
  // O_NOFOLLOW refuses a symlink; size check and read use the same descriptor.
  const path=resolve(dir,p.file);let fd;try{fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);}catch{fail();}
  let b;try{const s=fstatSync(fd);if(!s.isFile()||s.size<30||s.size>100*1024)fail();b=readFileSync(fd);}finally{closeSync(fd);}if(b.toString('ascii',0,4)!=='RIFF'||b.readUInt32LE(4)+8!==b.length||b.toString('ascii',8,16)!=='WEBPVP8X'||b.readUInt32LE(16)!==10||(b[20]&0x10)!==0x10||(b[20]&0x02)!==0||b.readUIntLE(24,3)+1!==384||b.readUIntLE(27,3)+1!==384)fail();
  if(createHash('sha256').update(b).digest('hex')!==p.sha256)fail();hashes.add(p.sha256);
 }
 return {identityStatus:manifest.identityStatus,characterId:manifest.characterId,verifiedAssets:POSES.length,verifiedWorldProps:1,artisticallyVerified:false};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){try{console.log(JSON.stringify(verifyCharacterAssets(process.argv[2])));}catch{console.error('COMMON_CHARACTER_ASSET_CONTRACT_INVALID');process.exitCode=1;}}
