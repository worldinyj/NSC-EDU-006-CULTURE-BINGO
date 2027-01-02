/** CULTURE BINGO v4 가상 초안 후보 아카이브 생성기 (개발용, 결정적).
 *
 * source.mjs 의 가상 초안 문구 + content-bundle.json 의 기존 5팩(변경 없음)을
 * 미서명 후보 아카이브 {bundle,evidence:[],events:[],trust:[]} 로 만든다.
 * 같은 입력이면 항상 같은 바이트를 쓴다. 서명·승인·게시·활성화는 하지 않는다.
 * 실행: node content-drafts/v4/build-v4.mjs
 */
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {NEW_PACKS} from './source.mjs';

const here=fileURLToPath(new URL('./',import.meta.url));
export const BUNDLE_PATH=resolve(here,'../../content-bundle.json');
export const ARCHIVE_PATH=resolve(here,'BINGO_V4_CANDIDATE_ARCHIVE.json');

const unique=xs=>[...new Set(xs)];
const principleOf=a=>a.slice(0,2);

function buildTile([id,label,attr]){
  return {
    id,label,
    principleRefs:[principleOf(attr)],
    attributeRefs:[attr],
    behaviorRefs:[],
    contentType:'educational_paraphrase',
    sourceRef:'사용자 제공 10원칙·40속성: '+attr,
    reviewStatus:'draft',
  };
}
function buildRound([id,scenario,acceptedTileIds,explanation],tiles){
  const byId=new Map(tiles.map(t=>[t.id,t]));
  for(const t of acceptedTileIds)if(!byId.has(t))throw new Error('unknown tile '+t+' in '+id);
  return {
    id,scenario,scenarioType:'fictional',
    acceptedTileIds:[...acceptedTileIds],
    explanation,
    // 게임 검증기 규칙: sourceRefs = 인정 타일 속성의 집합 (순서는 인정 타일 순).
    sourceRefs:unique(acceptedTileIds.flatMap(t=>byId.get(t).attributeRefs)),
    reviewStatus:'draft',
  };
}
function coverageNote(tiles){
  const order=['PA','QA','CO','LA','DM','WE','CL','PI','RC','WP'];
  const attrs=unique(tiles.flatMap(t=>t.attributeRefs)).sort((a,b)=>order.indexOf(principleOf(a))-order.indexOf(principleOf(b))||a.localeCompare(b));
  const principles=unique(attrs.map(principleOf));
  return 'v4 가상 초안(전문가 검토 전·비활성). 원칙: '+principles.join(', ')+' / 속성: '+attrs.join(', ')+'.';
}
export function buildPack(src,frameworkVersion){
  const tiles=src.tiles.map(buildTile);
  return {
    schemaVersion:'1.0',
    packId:src.packId,
    version:1,
    status:'draft',
    title:src.title,
    sourceType:'user_guidelines_fictional_example',
    audience:[...src.audience],
    frameworkVersion,
    review:null,
    tiles,
    rounds:src.rounds.map(r=>buildRound(r,tiles)),
    coverageNote:coverageNote(tiles),
  };
}
export function buildArchive(bundleText=readFileSync(BUNDLE_PATH,'utf8')){
  const base=JSON.parse(bundleText);
  const frameworkVersion='user-provided-'+base.framework.source.receivedAt;
  const bundle={
    framework:base.framework,
    behaviors:base.behaviors,
    packs:[...base.packs,...NEW_PACKS.map(p=>buildPack(p,frameworkVersion))],
  };
  return {bundle,evidence:[],events:[],trust:[]};
}
export const serialize=archive=>JSON.stringify(archive,null,2)+'\n';

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const text=serialize(buildArchive());
  writeFileSync(ARCHIVE_PATH,text);
  const a=JSON.parse(text);
  console.log(JSON.stringify({written:ARCHIVE_PATH,packs:a.bundle.packs.length,newPacks:NEW_PACKS.length,bytes:Buffer.byteLength(text)}));
}
