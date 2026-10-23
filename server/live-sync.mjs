import {UserError} from './email.mjs';
import {crmEpoch} from './crm-reset.mjs';
export async function liveSyncState(env,auth){
 const commercial=['admin','coordinator','commercial'].includes(auth.role),operations=['admin','coordinator','stock','maintenance','dispatch'].includes(auth.role);
 if(!commercial&&!operations)throw new UserError('Acesso não autorizado.',403);
 const all=Object.fromEntries(((await env.DB.prepare('SELECT id,revision FROM live_sync_versions').all()).results||[]).map(r=>[r.id,r.revision]));
 const versions={};for(const group of [...(commercial?['crm','goals']:[]),'inventory','workflow',...(operations?['service']:[])])versions[group]=all[group]||0;
 if(commercial){const personal=await env.DB.prepare('SELECT revision FROM user_activities WHERE user_id=?').bind(auth.id).first();versions.personal=(await crmEpoch(env)||'initial')+':'+(personal?.revision??0);}
 return {version:'1.32',intervalMs:5000,versions,checkedAt:new Date().toISOString()};
}
