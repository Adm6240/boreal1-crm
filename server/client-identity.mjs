import {UserError} from './email.mjs';

const compact=value=>String(value||'').normalize('NFC').toLocaleLowerCase('pt-BR').trim().replace(/\s+/g,' ').replace(/(\d) (?=\p{L})/gu,'$1');
const same=(name,state,c)=>state===c.state&&compact(name)===compact(c.name);

// Stable IDs are authoritative. Legacy names are accepted only when unambiguous.
export async function lookupClient(env,c){
  if(c.clientId){
    const row=await env.DB.prepare('SELECT * FROM history_clients WHERE id = ?').bind(c.clientId).first();
    if(!row)throw new UserError('Cliente não encontrado. Reabra a ficha do cliente.',404);
    return row;
  }
  const exact=await env.DB.prepare('SELECT * FROM history_clients WHERE legacy_key = ?').bind(c.key).first();
  if(exact)return exact;
  const rows=(await env.DB.prepare('SELECT * FROM history_clients WHERE state = ?').bind(c.state).all()).results||[];
  const ids=new Set(rows.filter(row=>same(row.name,row.state,c)).map(row=>row.id));
  const profiles=(await env.DB.prepare('SELECT id,origin_name,origin_state FROM client_profiles WHERE origin_state = ?').bind(c.state).all()).results||[];
  for(const profile of profiles)if(same(profile.origin_name,profile.origin_state,c))ids.add(profile.id);
  if(ids.size>1)throw new UserError('Há mais de um cadastro compatível. Abra o cliente pelo cadastro para consultar os pedidos.',409);
  if(!ids.size)return null;
  return env.DB.prepare('SELECT * FROM history_clients WHERE id = ?').bind([...ids][0]).first();
}
