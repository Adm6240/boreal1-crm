import {UserError,limitedBody} from './email.mjs';
import {audit} from './security.mjs';
const key=v=>v.normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');
export const canManageTeam=actor=>actor.role==='admin'||actor.role==='technical-director'||actor.profileRole==='technical-director';
export async function maintenanceTeam(env){
 const records=(await env.DB.prepare('SELECT name,name_key,active FROM maintenance_technicians').all()).results||[],accounts=(await env.DB.prepare("SELECT id,name FROM app_users WHERE active=1 AND role='maintenance' ORDER BY name").all()).results||[],blocked=new Set(records.filter(r=>!r.active).map(r=>r.name_key)),seen=new Set(),team=[];
 for(const entry of [...accounts,...records.filter(r=>r.active).map(r=>({id:'team:'+r.name,name:r.name}))]){const k=key(entry.name);if(blocked.has(k)||seen.has(k))continue;seen.add(k);team.push(entry);}
 return team.sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
}
export async function maintenanceTeamApi(request,env,actor){
 if(!['admin','technical-director','maintenance','stock','dispatch','accounting','commercial','coordinator','ceo'].includes(actor.role))throw new UserError('Acesso não permitido.',403);
 const manage=canManageTeam(actor);
 if(request.method==='GET')return {technicians:await maintenanceTeam(env),canManage:manage,...(manage?{accounts:(await env.DB.prepare("SELECT id,user_code AS userCode,name,active FROM app_users WHERE role='maintenance' AND deleted_at IS NULL ORDER BY name").all()).results||[]}: {})};
 if(!manage)throw new UserError('Somente o Diretor Técnico ou administrador pode gerenciar técnicos.',403);
 if(!['POST','DELETE'].includes(request.method))throw new UserError('Método não permitido.',405);
 let b;try{b=JSON.parse(new TextDecoder().decode(await limitedBody(request,2048)));}catch{throw new UserError('Dados inválidos.');}
 if(typeof b?.name!=='string'||!b.name.trim()||b.name.trim().length>100||/[\x00-\x1f]/.test(b.name))throw new UserError('Informe o nome do técnico, até 100 caracteres.');
 const name=b.name.trim().normalize('NFC'),nameKey=key(name),active=request.method==='POST'?1:0;
 if(!active&&!(await maintenanceTeam(env)).some(t=>key(t.name)===nameKey))throw new UserError('Técnico não encontrado.',404);
 if(active&&(await maintenanceTeam(env)).some(t=>key(t.name)===nameKey))throw new UserError('Este técnico já está cadastrado.',409);
 await env.DB.prepare('INSERT INTO maintenance_technicians(name_key,name,active,updated_by,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(name_key) DO UPDATE SET name=excluded.name,active=excluded.active,updated_by=excluded.updated_by,updated_at=excluded.updated_at').bind(nameKey,name,active,actor.id,new Date().toISOString()).run();
 await audit(env,actor,active?'maintenance_technician_added':'maintenance_technician_removed',name);return {ok:true};
}
