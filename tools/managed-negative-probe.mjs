/** Child-process probe for the managed-environment negative test. Prints only
 * fixed result codes; no keys, subjects or tokens are written anywhere. */
import {generateKeyPairSync,createHash} from 'node:crypto';
import {createSyntheticPreviewBoundary} from '../synthetic-preview-boundary.mjs';
import {createServer} from '../server.mjs';
import {managedRuntimeSignals} from './runtime-profile.mjs';
const audience='/projects/123456789/locations/asia-northeast3/services/synthetic-bingo';
const pair=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const binding=createHash('sha256').update(JSON.stringify(['https://cloud.google.com/iap',audience,'synthetic-sub-a'])).digest('hex');
const out={signals:managedRuntimeSignals(process.env)};
try{
 createServer({previewDemoMode:true,syntheticIapBoundary:createSyntheticPreviewBoundary({explicitSyntheticOnly:true,audience,keys:[{kid:'synthetic-test',publicKeyPem:pair.publicKey.export({type:'spki',format:'pem'})}],clock:()=>1000000,approvedBindings:[binding]})});
 out.syntheticBoundary='CREATED_UNEXPECTEDLY';
}catch(e){out.syntheticBoundary=/^SYNTHETIC_PREVIEW_[A-Z_]+$/.test(e.message)?e.message:'OTHER_ERROR';}
try{createServer({previewDemoMode:true});out.ordinaryPreview='created';}catch{out.ordinaryPreview='failed';}
process.stdout.write(JSON.stringify(out));
