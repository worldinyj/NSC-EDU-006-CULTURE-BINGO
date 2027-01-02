/** Classifies where a regression run happens. Read-only: never edits process.env.
 * 'managed' means a hosted runtime marker is present (Cloud Run K_SERVICE, or
 * NODE_ENV=production). The synthetic preview guard in server.mjs denies both. */
export const MANAGED_SIGNAL_NAMES=Object.freeze(['K_SERVICE','NODE_ENV=production']);
export function managedRuntimeSignals(env=process.env){
 const out=[];
 if(typeof env.K_SERVICE==='string'&&env.K_SERVICE.length>0)out.push('K_SERVICE');
 if(env.NODE_ENV==='production')out.push('NODE_ENV=production');
 return out;
}
export function runtimeProfile(env=process.env){return managedRuntimeSignals(env).length?'managed':'local';}
