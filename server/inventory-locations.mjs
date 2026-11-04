import {UserError} from './email.mjs';

export function stockLocation(value='Boreal') {
 if(!['Boreal','Aurora','Boreal Filial ES'].includes(value))throw new UserError('Selecione o estoque Boreal, Filial Aurora ou Boreal Filial ES.');
 return value;
}

// Each location has its own item identity, so existing balance, reservation,
// serial, correction and dispatch transactions continue to use isolated stock.
export async function itemAtLocation(env,id,value) {
 const location=stockLocation(value),item=await env.DB.prepare('SELECT * FROM inventory_items WHERE id=?').bind(id).first();
 if(!item)throw new UserError('Item de estoque não encontrado.',404);
 if(item.location===location)return item.id;
 const match=await env.DB.prepare('SELECT * FROM inventory_items WHERE sku=? AND location=?').bind(item.sku,location).first();
 if(match){if(match.kind!==item.kind||match.condition!==item.condition)throw new UserError('Confira o cadastro deste código na unidade de destino.',409);return match.id;}
 const target=crypto.randomUUID();
 await env.DB.prepare('INSERT INTO inventory_items (id,sku,name,manufacturer,kind,condition,balance,minimum,created_at,location) VALUES (?,?,?,?,?,?,0,?,?,?) ON CONFLICT(sku,location) DO NOTHING').bind(target,item.sku,item.name,item.manufacturer,item.kind,item.condition,item.minimum,new Date().toISOString(),location).run();
 return (await env.DB.prepare('SELECT id FROM inventory_items WHERE sku=? AND location=?').bind(item.sku,location).first()).id;
}

export async function linesAtLocation(env,lines,location){
 const result=[];for(const line of lines)result.push({...line,itemId:await itemAtLocation(env,line.itemId,location)});return result;
}
