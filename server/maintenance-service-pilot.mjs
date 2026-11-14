import {UserError} from './email.mjs';
export async function maintenanceServicePilot(request,env,auth){
 if(!['admin','executive-director','maintenance'].includes(auth.role))throw new UserError('Acesso restrito à diretoria e Manutenção.',403);
 if(request.method!=='GET')throw new UserError('O piloto permite somente consulta.',405);
 const rows=(await env.DB.prepare("SELECT id,os_code AS os,kind,technician,occurred_at AS occurredAt,os_status AS status FROM maintenance_service_pilot ORDER BY occurred_at DESC,id").all()).results||[];
 return {month:'2026-11',source:'Amostra enviada do Access',sourceOS:288,live:false,goal:15,weights:{budget:2,closure:3},rows};
}
