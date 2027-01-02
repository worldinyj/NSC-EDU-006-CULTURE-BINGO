/** CULTURE BINGO · OPIS 공개 사건 기반 초안 팩 생성기 (개발용, 결정적, 비활성).
 * opis-source.mjs → OPIS_BINGO_DRAFT_PACKS.json. 서명·승인·게시·활성화는 하지 않는다.
 * 실행: node content-drafts/opis/build-opis.mjs
 */
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {OPIS_PACKS,EVENTS,opisSourceFor} from './opis-source.mjs';
import {validateDraftPack,allowedHosts,newestDraftPacks} from '../../content-review.mjs';

const here=fileURLToPath(new URL('./',import.meta.url));
export const BUNDLE_PATH=resolve(here,'../../content-bundle.json');
export const OUT_PATH=resolve(here,'OPIS_BINGO_DRAFT_PACKS.json');
// Development bundle with the OPIS packs switched on (Robert's owner approval, 2027-01-02).
// The shipped content-bundle.json stays fictional-only; launchers opt in via CONTENT_BUNDLE_PATH.
export const ACTIVE_BUNDLE_PATH=resolve(here,'content-bundle.with-opis.json');
export const SOURCE_HOSTS=allowedHosts('opis.kins.re.kr');
// 화면 문장(제목·타일·상황·해설)에는 실제 호기명·날짜·단위 수치·조작 지시를 넣지 않는다.
export const SCREEN_TEXT_DENY=/(?:https?:\/\/|\b\d+(?:\.\d+)?\s*(?:MPa|kPa|psi|rpm|MWt|MWe|kV|bar|°C|℃|mSv|Gy|kg|Bq)\b|(?:고리|한빛|한울|월성|신고리|새울|신한울|신월성)\s*(?:\d+\s*호기|원전|발전소)|\b\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\b|\b(?:19|20)\d{2}년|취약점|설정값\s*변경|수동으로\s*(?:열|닫|기동|정지|해제|차단))/iu;
const uniq=xs=>[...new Set(xs)];

export function buildOpisPacks(bundle){
  const fw='user-provided-'+bundle.framework.source.receivedAt;
  return OPIS_PACKS.map(src=>{
    const tiles=src.tiles.map(([id,label,attr])=>({id,label,principleRefs:[attr.slice(0,2)],attributeRefs:[attr],behaviorRefs:[],
      contentType:'educational_paraphrase',sourceRef:'사용자 제공 10원칙·40속성: '+attr,reviewStatus:'draft'}));
    const by=new Map(tiles.map(t=>[t.id,t]));
    const rounds=src.rounds.map(([id,scenario,acc,explanation,ev])=>{
      for(const t of acc)if(!by.has(t))throw new Error('unknown tile '+t+' in '+src.packId+'/'+id);
      return {id,scenario,scenarioType:'fictional',acceptedTileIds:[...acc],explanation,
        sourceRefs:uniq(acc.flatMap(t=>by.get(t).attributeRefs)),reviewStatus:'draft',opisSources:[opisSourceFor(ev)]};
    });
    const attrs=uniq(tiles.map(t=>t.attributeRefs[0]));
    const pack={schemaVersion:'1.0',packId:src.packId,version:1,status:'draft',title:src.title,sourceType:'opis_derived',
      audience:[...src.audience],frameworkVersion:fw,review:null,tiles,rounds,
      coverageNote:'KINS OPIS 공개 사건요약 기반 교육 팩(개발판 켜짐·소유자 승인, 전문가 검토 전). 속성: '+attrs.join(', ')+'.'};
    validateDraftPack(bundle,pack,{sourceHosts:SOURCE_HOSTS});
    return pack;
  });
}
export function buildArchiveJson(bundle){
  return JSON.stringify({classification:'opis-derived-draft-not-active',
    rightsStatus:'owner-confirmed-public-2027-01-02',reviewStatus:'pending',viewedAt:'2027-01-02 KST',
    events:EVENTS,packs:buildOpisPacks(bundle)},null,2)+'\n';
}
export function buildActiveBundleJson(bundle){
  const active={framework:bundle.framework,behaviors:bundle.behaviors,packs:[...bundle.packs,...buildOpisPacks(bundle)]};
  newestDraftPacks(active,{sourceHosts:SOURCE_HOSTS});
  return JSON.stringify(active,null,2)+'\n';
}
if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
  const bundle=JSON.parse(readFileSync(BUNDLE_PATH,'utf8'));
  writeFileSync(OUT_PATH,buildArchiveJson(bundle));
  writeFileSync(ACTIVE_BUNDLE_PATH,buildActiveBundleJson(bundle));
  console.log('wrote',OUT_PATH,ACTIVE_BUNDLE_PATH);
}
