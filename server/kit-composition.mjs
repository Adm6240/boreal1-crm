import '../public/assets/kit-composition.js';
import {UserError} from './email.mjs';
export async function defineKit(env,parts,raw=parts){
 const result=[],locations=new Set();for(const part of parts){const item=await env.DB.prepare('SELECT * FROM inventory_items WHERE id=?').bind(part.itemId).first(),source=raw.find(p=>p.itemId===part.itemId)||part;
  if(source.entryIncluded!==undefined&&typeof source.entryIncluded!=='boolean')throw new UserError('Informe se o componente é recebido na entrada.');
  if(item?.location)locations.add(item.location);if(locations.size>1)throw new UserError('Os componentes do kit devem pertencer à mesma unidade de estoque.');
  const entryIncluded=globalThis.BorealKitComposition.received(source,item);
  if(item?.kind==='equipment'&&!entryIncluded)throw new UserError('O equipamento deve fazer parte da composição de entrada.');
  result.push({...part,entryIncluded});
 }
 if(!result.some(p=>p.entryIncluded))throw new UserError('Selecione ao menos um componente recebido na entrada.');
 return result;
}
export async function entryKitParts(env,parts){return (await defineKit(env,parts)).filter(p=>p.entryIncluded);}

export async function validateKitOutbound(env,items,lines,location='Boreal'){
 const requested=items.filter(item=>item.kind==='equipment'&&item.supplyMode==='kit'&&item.quantity>0);if(!requested.length)return;
 const catalog=(await env.DB.prepare('SELECT * FROM inventory_items').all()).results||[],kits=(await env.DB.prepare('SELECT components FROM inventory_kits').all()).results||[];
 const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
 const mappedKits=kits.map(k=>JSON.parse(k.components).map(part=>{const source=catalog.find(i=>i.id===part.itemId),target=globalThis.BorealKitComposition.resolveAtLocation(source,catalog,location);return target?{...part,itemId:target.id}:null;})).filter(parts=>parts.every(Boolean)&&new Set(parts.map(p=>p.itemId)).size===parts.length);
 const allocated=new Map(),required=new Map();
 const equipment=lines.filter(line=>catalog.find(i=>i.id===line.itemId)?.kind==='equipment');
 for(const request of requested){
  let chosen=equipment.filter(line=>{const item=catalog.find(i=>i.id===line.itemId);return [item.name,item.sku].some(v=>norm(v)===norm(request.description)||norm(v)===norm([request.brand,request.description].filter(Boolean).join(' ')));});
  if(!chosen.length&&items.filter(i=>i.kind==='equipment'&&i.quantity>0).length===1)chosen=equipment;
  if(!chosen.length)throw new UserError('Identifique o kit completo deste modelo na separação de estoque.',409);
  let remaining=request.quantity;
  for(const selected of chosen){const amount=Math.min(remaining,selected.quantity-(allocated.get(selected.itemId)||0));if(amount<=0)continue;remaining-=amount;allocated.set(selected.itemId,(allocated.get(selected.itemId)||0)+amount);const options=mappedKits.filter(parts=>parts.some(p=>p.itemId===selected.itemId));
   const valid=options.find(parts=>{const main=parts.find(p=>p.itemId===selected.itemId),count=amount/main.quantity;return Number.isInteger(count)&&parts.every(p=>(lines.find(line=>line.itemId===p.itemId)?.quantity||0)>=(required.get(p.itemId)||0)+p.quantity*count);});
   if(valid){const count=amount/valid.find(p=>p.itemId===selected.itemId).quantity;for(const part of valid)required.set(part.itemId,(required.get(part.itemId)||0)+part.quantity*count);}
   if(!valid)throw new UserError('Pedido de kit completo: selecione a composição de saída com todos os acessórios, incluindo a capa cadastrada para o modelo.',409);
  }
  if(remaining>0)throw new UserError('A quantidade de kits separada é menor que a quantidade informada para esta remessa. Para atendimento parcial, ajuste a quantidade da remessa e confira os componentes reservados.',409);
 }
}
