import {addMonths} from './maintenance.mjs';
import {entryKitParts} from './kit-composition.mjs';
import {itemAtLocation,linesAtLocation,stockLocation} from './inventory-locations.mjs';
import {UserError,limitedBody} from './email.mjs';
import {inventoryDate,validateStockLines} from './inventory.mjs';
const all=async(env,sql,...args)=>(await env.DB.prepare(sql).bind(...args).all()).results||[];
const norm=v=>v.normalize('NFKC').replace(/\s+/g,'').toUpperCase();
const hash=async value=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value))))].map(b=>b.toString(16).padStart(2,'0')).join('');
const text=(v,label,max=100,required=true)=>{if(typeof v!=='string'||v.length>max||required&&!v.trim())throw new UserError('Confira '+label+'.');return v.trim();};
const serial=(v,label)=>{v=text(v??'',label,100,false);if(v&&(/^[+-]?\d+(?:[.,]\d+)?e[+-]?\d+$/i.test(v)||/[\x00-\x1f]/.test(v)))throw new UserError(label+': informe o serial completo como texto, sem notação científica.');return v;};
const chunks=(a,n=100)=>Array.from({length:Math.ceil(a.length/n)},(_,i)=>a.slice(i*n,(i+1)*n));
const label=k=>k==='battery'?'Bateria':k==='charger'?'Carregador':'Equipamento';
const fail=message=>{throw new UserError(message,409);};
export const criticalKitAlert='⚠️ Atenção: Estoque de acessórios avulsos insuficiente para atender o pedido. Deseja utilizar os acessórios dos kits completos para atender a esta venda?';
async function body(request){try{return JSON.parse(new TextDecoder().decode(await limitedBody(request,4*1024*1024)));}catch(e){if(e instanceof UserError)throw e;throw new UserError('Dados inválidos.');}}
function allowed(auth,roles){if(!['admin',...roles].includes(auth.role))throw new UserError('Seu perfil não permite esta operação.',403);}
async function receivePlan(env,b,{manual=false,maxRows=100}={}){
 if(!b||typeof b!=='object'||Array.isArray(b))throw new UserError('Dados da importação inválidos.');
 const filename=text(b.filename,'nome do arquivo',250),date=inventoryDate(b.date),mode=b.mode;
 if(!['entry','identify'].includes(mode))throw new UserError('Escolha nova entrada ou identificação de saldo existente.');
 if(!Array.isArray(b.rows)||!b.rows.length||b.rows.length>maxRows)throw new UserError(`Envie de 1 a ${maxRows.toLocaleString('pt-BR')} linhas por lote.`);
 if(b.rows.some(r=>!r||typeof r!=='object'||Array.isArray(r)))throw new UserError('Linha inválida na planilha.');
 const rows=b.rows.map((r,i)=>({equipment:serial(r.equipment,'Serial do equipamento'),seal:serial(r.seal,'Lacre'),battery:serial(r.battery,'Serial da bateria'),charger:serial(r.charger,'Serial do carregador'),sheet:text(r.sheet||'Planilha','aba',100),line:Number.isSafeInteger(r.line)&&r.line>0?r.line:i+1}));
 if(rows.some(r=>!r.equipment&&!r.battery&&!r.charger||r.seal&&!r.equipment))throw new UserError('Linha vazia ou lacre sem equipamento. Confira a planilha.');
 const mapping={};for(const kind of ['equipment','battery','charger'])if(rows.some(r=>r[kind])||kind!=='equipment'&&rows.some(r=>r.equipment)&&(!manual||b.mapping?.[kind]))mapping[kind]=text(b.mapping?.[kind],'o cadastro de '+label(kind),80);
 if(new Set(Object.values(mapping)).size!==Object.keys(mapping).length)throw new UserError('Use cadastros distintos para equipamento, bateria e carregador.');
 const catalog=await all(env,"SELECT i.*,c.status AS verification FROM inventory_items i LEFT JOIN inventory_import_items c ON c.item_id=i.id WHERE i.id IN (SELECT value FROM json_each(?))",JSON.stringify(Object.values(mapping)));
 for(const [kind,id] of Object.entries(mapping)){const item=catalog.find(i=>i.id===id);if(!item||item.kind!==(kind==='equipment'?'equipment':'accessory'))throw new UserError('Selecione o cadastro correto de '+label(kind)+'.');if(item.verification==='pending')fail(item.name+' está aguardando conferência de estoque.');}
 if(new Set(catalog.map(i=>i.location)).size>1)throw new UserError('Todos os componentes do kit devem pertencer ao mesmo estoque.');
 const registeredKinds=await all(env,'SELECT DISTINCT item_id,kind FROM inventory_serial_units WHERE item_id IN (SELECT value FROM json_each(?))',JSON.stringify(Object.values(mapping)));
 for(const [kind,item] of Object.entries(mapping))if(registeredKinds.some(u=>u.item_id===item&&u.kind!==kind))throw new UserError('Este cadastro já controla outro tipo de serial. Use um cadastro próprio para '+label(kind)+'.');
 let id='sr-'+await hash({date,mode,mapping,rows:rows.map(({sheet,line,...r})=>r)}),prior;
 for(let generation=0;generation<100;generation++){prior=await env.DB.prepare('SELECT id FROM inventory_serial_receipts WHERE id=?').bind(id).first();if(!prior)break;const state=await env.DB.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status <> 'voided' THEN 1 ELSE 0 END) AS active FROM inventory_serial_units WHERE receipt_id=?").bind(id).first();if(!state.total||state.active)break;id='sr-'+await hash({reentryOf:id});if(generation===99)fail('Limite de recadastros atingido.');}
 const units=[],seen=new Set(),seals=new Set();
 for(const r of rows){const equipmentId=r.equipment?'su-'+await hash(['equipment',norm(r.equipment),id]):null;
  if(r.seal){if(seals.has(norm(r.seal)))throw new UserError('Lacre repetido no arquivo: '+r.seal);seals.add(norm(r.seal));}
  for(const kind of ['equipment','battery','charger'])if(r[kind]){const identity=kind+'|'+norm(r[kind]);if(seen.has(identity))throw new UserError('Serial repetido no arquivo: '+r[kind]);seen.add(identity);units.push({id:kind==='equipment'?equipmentId:'su-'+await hash([kind,norm(r[kind]),id]),item:mapping[kind],kind,serial:r[kind],key:norm(r[kind]),seal:kind==='equipment'?r.seal||null:null,sealKey:kind==='equipment'&&r.seal?norm(r.seal):null,parent:kind==='equipment'?null:equipmentId,origin:kind==='equipment'?null:equipmentId,payload:JSON.stringify({filename,sheet:r.sheet,line:r.line,...(kind==='equipment'?{batteryItemId:mapping.battery,chargerItemId:mapping.charger,originalBattery:r.battery,originalCharger:r.charger}:{})})});}
 }
 const counts={complete:rows.filter(r=>r.equipment&&r.battery&&r.charger).length,incomplete:rows.filter(r=>r.equipment&&(!r.battery||!r.charger)).length,batteries:rows.filter(r=>!r.equipment&&r.battery).length,chargers:rows.filter(r=>!r.equipment&&r.charger).length,equipment:rows.filter(r=>r.equipment).length};
 const plan={id,filename,date,mode,mapping,rows,units,counts,alreadyImported:!!prior};if(prior)return plan;
 const existing=await all(env,"SELECT u.serial,u.seal FROM json_each(?) v JOIN inventory_serial_units u ON u.kind=json_extract(v.value,'$.kind') AND u.serial_key=json_extract(v.value,'$.key') WHERE u.status <> 'voided' UNION ALL SELECT u.serial,u.seal FROM json_each(?) v JOIN inventory_serial_units u ON u.seal_key=v.value WHERE u.status <> 'voided' LIMIT 1",JSON.stringify(units.map(({kind,key})=>({kind,key}))),JSON.stringify([...seals]));if(existing.length)fail('Serial ou lacre já cadastrado: '+(existing[0].serial||existing[0].seal)+'. Nenhum registro deste lote foi importado.');
 if(mode==='identify'){const tracked=await all(env,"SELECT item_id,COUNT(*) AS n FROM inventory_serial_units WHERE status='available' AND item_id IN (SELECT value FROM json_each(?)) GROUP BY item_id",JSON.stringify(Object.values(mapping)));for(const item of catalog){const needed=units.filter(u=>u.item===item.id).length;if(needed>item.balance-(tracked.find(t=>t.item_id===item.id)?.n||0))fail('Saldo sem serial insuficiente para identificar '+item.name+'. Use Nova entrada somente se for mercadoria adicional.');}}
 return plan;
}
async function applyReceipt(env,b,user,options={}){
 if(b.confirmed!==true)throw new UserError('Confirme a conferência da prévia.');const p=await receivePlan(env,b,options);if(b.previewId!==p.id)fail('A prévia mudou. Confira novamente antes de importar.');if(p.alreadyImported)return {id:p.id,alreadyImported:true,counts:p.counts};
 const now=new Date().toISOString(),integration=options.integration,statements=[];
 if(integration?.kitSnapshot)statements.push(env.DB.prepare("SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_kits WHERE id=? AND name=? AND components=?) THEN 1 ELSE json('kit_changed') END").bind(integration.kitSnapshot.id,integration.kitSnapshot.name,integration.kitSnapshot.components));
 statements.push(env.DB.prepare('INSERT INTO inventory_serial_receipts VALUES (?,?,?,?,?,?,?)').bind(p.id,p.filename,p.date,p.mode,JSON.stringify({mapping:p.mapping,counts:p.counts,...(integration?{integration:integration.details,signature:integration.signature}:{})}),user,now));
 if(p.mode==='entry'){const lines=integration?integration.lines:[...new Set(p.units.map(u=>u.item))].map(item=>({itemId:item,quantity:p.units.filter(u=>u.item===item).length}));for(const line of lines){const context=integration?{...integration.context,entryId:p.id}:{reference:p.filename};statements.push(env.DB.prepare("INSERT INTO inventory_movements (id,item_id,delta,date,kind,context,note,revision,author_id,created_at) VALUES (?,?,?,?,'entry',?,?,1,?,?)").bind(p.id+':'+line.itemId,line.itemId,line.quantity,p.date,JSON.stringify(context),integration?.note||'Entrada por seriais',user,now));}}
 // Equipment first: parents exist before accessories and their validation triggers.
 for(const batch of chunks([...p.units].sort((a,b)=>(a.kind==='equipment'?-1:0)-(b.kind==='equipment'?-1:0))))statements.push(env.DB.prepare(`INSERT INTO inventory_serial_units (id,item_id,kind,serial,serial_key,seal,seal_key,parent_id,origin_id,receipt_id,payload,created_at) SELECT json_extract(value,'$.id'),json_extract(value,'$.item'),json_extract(value,'$.kind'),json_extract(value,'$.serial'),json_extract(value,'$.key'),json_extract(value,'$.seal'),json_extract(value,'$.sealKey'),json_extract(value,'$.parent'),json_extract(value,'$.origin'),?,json_extract(value,'$.payload'),? FROM json_each(?)`).bind(p.id,now,JSON.stringify(batch)));
 for(const batch of chunks(p.units))statements.push(env.DB.prepare(`INSERT INTO inventory_serial_events SELECT ?||json_extract(value,'$.id'),json_extract(value,'$.id'),?,NULL,NULL,json_extract(value,'$.payload'),?,? FROM json_each(?)`).bind(p.id+':',p.mode,user,now,JSON.stringify(batch)));
 const equipmentByKey=new Map(p.units.filter(u=>u.kind==='equipment').map(u=>[u.key,u.id])),shortages=[];
 for(const r of p.rows)if(r.equipment){const equipment=equipmentByKey.get(norm(r.equipment));for(const kind of ['battery','charger'])if(!r[kind])shortages.push({equipment,kind});}
 for(const batch of chunks(shortages))statements.push(env.DB.prepare(`INSERT INTO inventory_serial_shortages (id,equipment_id,kind,active_key,created_at) SELECT ?||json_extract(value,'$.equipment')||':'||json_extract(value,'$.kind'),json_extract(value,'$.equipment'),json_extract(value,'$.kind'),json_extract(value,'$.equipment')||':'||json_extract(value,'$.kind'),? FROM json_each(?)`).bind(p.id+':',now,JSON.stringify(batch)));
 try{await env.DB.batch(statements);}catch(e){if(/UNIQUE|serial_balance|serial_parent|kit_changed|malformed JSON/.test(String(e)))fail('O estoque mudou ou estes seriais já foram importados. Atualize a prévia; nenhum saldo deste lote foi alterado.');throw e;}
 return {id:p.id,counts:p.counts,alreadyImported:false};
}
// The item or kit is resolved on the server, so client-supplied serials cannot change its composition.
async function integratedPlan(env,b){
 if(!b||!['item','kit'].includes(b.type)||!Number.isSafeInteger(b.quantity)||b.quantity<1||b.quantity>1000)throw new UserError('Informe de 1 a 1.000 unidades para preencher os seriais.');
 const date=inventoryDate(b.date),reference=text(b.reference,'origem / documento',200),note=text(b.note??'','observação',3000,false);let lines,kitSnapshot=null,context={reference},mapping={},name='';
 const classify=item=>{const value=(item.name+' '+item.sku).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();return item.kind==='equipment'?'equipment':/bateria/.test(value)?'battery':/carregador|fonte/.test(value)?'charger':null;};
 if(b.type==='item'){
  const selected=await validateStockLines(env,[{itemId:await itemAtLocation(env,text(b.itemId,'item',80),b.location),quantity:b.quantity}]);lines=selected;const item=await env.DB.prepare('SELECT * FROM inventory_items WHERE id=?').bind(selected[0].itemId).first();const kind=classify(item);if(!kind)throw new UserError('Para este acessório, a tabela de seriais aceita baterias e carregadores/fontes. Registre os demais itens pela entrada por item.');mapping[kind]=item.id;name=item.name;
 }else{
  const id=text(b.kitId,'kit',80),condition=b.condition;if(!['new','used','refurbished'].includes(condition))throw new UserError('Selecione a condição do kit.');
  const kit=await env.DB.prepare('SELECT * FROM inventory_kits WHERE id=?').bind(id).first();if(!kit)throw new UserError('Kit não encontrado.',404);const components=await validateStockLines(env,await linesAtLocation(env,await entryKitParts(env,JSON.parse(kit.components)),b.location));lines=components.map(c=>({...c,quantity:c.quantity*b.quantity}));if(lines.some(l=>!Number.isSafeInteger(l.quantity)||l.quantity>1000000))throw new UserError('Quantidade inválida na composição do kit.');
  for(const c of components){const item=await env.DB.prepare('SELECT * FROM inventory_items WHERE id=?').bind(c.itemId).first(),kind=classify(item);if(!kind)continue;if(mapping[kind]||c.quantity!==1)throw new UserError('A tabela aceita um equipamento, uma bateria e uma fonte por kit. Confira a composição selecionada.');mapping[kind]=item.id;}
  if(!mapping.equipment)throw new UserError('A composição do kit precisa conter um equipamento para usar a tabela de seriais.');
  name=kit.name;kitSnapshot={id:kit.id,name:kit.name,components:kit.components};context={reference,model:'Entrada por kit · '+kit.name,kitId:id,kitName:kit.name,kitQuantity:b.quantity,condition};
 }
 if(!Array.isArray(b.rows)||b.rows.length!==b.quantity)throw new UserError('A tabela de seriais deve acompanhar a quantidade informada.');const rows=b.rows;
 for(const [index,row]of rows.entries()){
  if(!row||typeof row!=='object')throw new UserError('Confira a linha '+(index+1)+'.');for(const kind of ['equipment','battery','charger'])if(row[kind]&&!mapping[kind])throw new UserError('O serial na linha '+(index+1)+' não pertence à composição selecionada.');
  const main=b.type==='kit'?'equipment':Object.keys(mapping)[0];if(!String(row[main]||'').trim())throw new UserError('Preencha o serial do item em todas as linhas.');
 }
 const receipt={filename:'Entrada · '+reference,date,mode:'entry',mapping,rows},p=await receivePlan(env,receipt,{manual:true,maxRows:1000});const details={type:b.type,quantity:b.quantity,reference,note,...(kitSnapshot?{kitId:kitSnapshot.id,kitName:kitSnapshot.name,condition:b.condition,components:kitSnapshot.components}:{itemId:lines[0].itemId})};const signature=await hash({receipt:p.id,details,lines:lines.map(l=>[l.itemId,l.quantity])});
 if(p.alreadyImported){const saved=await env.DB.prepare('SELECT payload FROM inventory_serial_receipts WHERE id=?').bind(p.id).first(),stored=JSON.parse(saved.payload);if(stored.signature!==signature)fail('Estes seriais já pertencem a outra entrada. Confira os dados.');}
 return {receipt,p,signature,details,integration:{signature,details,lines,context,note,kitSnapshot},name};
}
export async function serialDispatchPlan(env,lines,selectedIds=null){
 if(selectedIds!==null&&(!Array.isArray(selectedIds)||selectedIds.length>30000))throw new UserError('Lista de seriais inválida.');
 const ids=lines.map(l=>l.itemId),tracked=await all(env,'SELECT DISTINCT item_id FROM inventory_serial_units WHERE item_id IN (SELECT value FROM json_each(?))',JSON.stringify(ids));if(!tracked.length)return {units:[],touched:[],borrowed:[],fingerprint:null};
 const available=await all(env,"SELECT * FROM inventory_serial_units WHERE status='available' ORDER BY created_at,id"),byId=new Map(available.map(u=>[u.id,u])),chosen=new Map(),selected=selectedIds===null?null:new Set(selectedIds);
 if(selected&&selected.size!==selectedIds.length)fail('Há seriais repetidos na tabela. Confira os números informados.');if(selected&&selectedIds.some(id=>typeof id!=='string'||!byId.has(id)))fail('Um ou mais seriais deixaram de estar disponíveis no estoque. Atualize a tabela e confira as saídas.');
 const childCounts=new Map();for(const unit of available)if(unit.parent_id)childCounts.set(unit.parent_id,(childCounts.get(unit.parent_id)||0)+1);
 const serializedLines=lines.filter(l=>tracked.some(t=>t.item_id===l.itemId));
 const choose=(line,candidates)=>{if(selected)candidates=candidates.filter(u=>selected.has(u.id));if(candidates.length<line.quantity)fail('Seriais disponíveis insuficientes para '+line.name+'. Identifique os seriais do saldo existente ou registre a entrada.');for(const u of candidates.slice(0,line.quantity))chosen.set(u.id,u);};
 for(const line of serializedLines.filter(l=>available.some(u=>u.item_id===l.itemId&&u.kind==='equipment')))choose(line,available.filter(u=>u.item_id===line.itemId).sort((a,b)=>Number(childCounts.get(b.id)===2)-Number(childCounts.get(a.id)===2)));
 for(const line of serializedLines.filter(l=>!chosen.size||!Array.from(chosen.values()).some(u=>u.item_id===l.itemId)))choose(line,available.filter(u=>u.item_id===line.itemId).sort((a,b)=>{const rank=u=>u.parent_id&&chosen.has(u.parent_id)?0:!u.parent_id?1:2;return rank(a)-rank(b);}));
 if(selected&&(selected.size!==chosen.size||[...selected].some(id=>!chosen.has(id))))fail('Os seriais não correspondem às quantidades do pedido.');
 const touched=new Map(),borrowed=[];
 for(const u of chosen.values())touched.set(u.id,{id:u.id,revision:u.revision,action:'dispatch',parent:null,status:'dispatched',fromParent:u.parent_id,kind:u.kind,serial:u.serial,itemId:u.item_id});
 for(const u of available){if(u.parent_id&&chosen.has(u.parent_id)&&!chosen.has(u.id))touched.set(u.id,{id:u.id,revision:u.revision,action:'detach',parent:null,status:'available',fromParent:u.parent_id,kind:u.kind,serial:u.serial,itemId:u.item_id});}
 for(const u of chosen.values())if(u.parent_id&&!chosen.has(u.parent_id)){const parent=byId.get(u.parent_id);if(!parent)fail('Vínculo de kit inválido. Atualize o estoque.');borrowed.push({id:u.id,kind:u.kind,serial:u.serial,equipmentId:parent.id,equipmentSerial:parent.serial,seal:parent.seal});if(!touched.has(parent.id))touched.set(parent.id,{id:parent.id,revision:parent.revision,action:'kit_split',parent:null,status:'available',fromParent:null,kind:'equipment',serial:parent.serial,itemId:parent.item_id});}
 for(const record of touched.values()){const parent=record.fromParent?byId.get(record.fromParent):null;record.equipmentSerial=parent?.serial||null;record.seal=parent?.seal||null;}
 for(const record of touched.values())if(record.action==='kit_split')record.removed=borrowed.filter(b=>b.equipmentId===record.id);
 const records=[...touched.values()].sort((a,b)=>a.id.localeCompare(b.id)),fingerprint=await hash({lines:lines.map(l=>[l.itemId,l.quantity]),records});
 return {units:[...chosen.values()].map(u=>({id:u.id,serial:u.serial,kind:u.kind,itemId:u.item_id,seal:u.seal,parentId:u.parent_id})),touched:records,borrowed,fingerprint};
}
export async function validateSerialDispatch(env,lines,saved,equipmentSerials=[]){
 if(saved&&(!Array.isArray(saved.unitIds)||saved.unitIds.length>30000))throw new UserError('Atualize a separação por seriais.');const p=await serialDispatchPlan(env,lines,saved?.unitIds??null);if(!p.units.length)return p;
 if(!saved||saved.fingerprint!==p.fingerprint)fail('Confira e salve a separação por seriais antes de despachar.');if(p.borrowed.length&&saved.allowKitBreak!==true)throw new UserError(criticalKitAlert,409);
 const equipment=p.units.filter(u=>u.kind==='equipment');if(equipment.some(u=>!equipmentSerials.some(s=>norm(s.serial)===norm(u.serial))))throw new UserError('Os seriais de equipamento conferidos devem corresponder aos separados no estoque.');return p;
}
// Hold stock records pending identification without claiming that their serials
// were shipped. Prefer coherent kits and retain original links in the events.
export async function serialReconciliationPlan(env,lines){
 const available=await all(env,"SELECT * FROM inventory_serial_units WHERE status='available' ORDER BY created_at,id"),chosen=new Map();
 const items=[];
 for(const line of lines){
  const item=await env.DB.prepare("SELECT i.balance,(SELECT COUNT(*) FROM inventory_serial_units s WHERE s.item_id=i.id AND s.status='available') tracked,i.kind FROM inventory_items i WHERE i.id=?").bind(line.itemId).first();
  if(!item||item.balance<line.quantity)fail('Saldo insuficiente para '+line.name+'.');
  items.push({line,item,needed:Math.max(0,item.tracked-(item.balance-line.quantity))});
 }
 items.sort((a,b)=>Number(b.item.kind==='equipment')-Number(a.item.kind==='equipment'));
 for(const {line,needed} of items){
  const candidates=available.filter(u=>u.item_id===line.itemId).sort((a,b)=>{
   const rank=u=>u.parent_id&&chosen.has(u.parent_id)?0:!u.parent_id?1:2;
   return rank(a)-rank(b);
  });
  if(candidates.length<needed)fail('Seriais indisponíveis para conciliação. Atualize o estoque.');
  for(const u of candidates.slice(0,needed))chosen.set(u.id,u);
 }
 const touched=new Map();
 const record=(u,action,status)=>({id:u.id,revision:u.revision,action,parent:null,status,fromParent:u.parent_id,kind:u.kind,serial:u.serial,itemId:u.item_id});
 for(const u of chosen.values())touched.set(u.id,record(u,'reconcile_pending','reconcile_pending'));
 // If an equipment record is held, detach unheld components so no available
 // component points to an unavailable parent. Its origin remains immutable.
 for(const u of available)if(u.parent_id&&chosen.has(u.parent_id)&&!chosen.has(u.id))touched.set(u.id,record(u,'detach','available'));
 return {units:[],borrowed:[],touched:[...touched.values()]};
}
export function serialDispatchStatements(env,row,workflow,plan,now){
 if(!plan?.touched.length)return [];const statements=[],gate="EXISTS(SELECT 1 FROM client_orders WHERE id=? AND json_extract(workflow,'$.mutationKey')=?)",user=workflow.events.at(-1).by;
 for(const batch of chunks(plan.touched))statements.push(env.DB.prepare(`INSERT INTO inventory_serial_events (id,unit_id,action,expected_revision,order_id,payload,author_id,created_at) SELECT ?||json_extract(value,'$.id'),json_extract(value,'$.id'),json_extract(value,'$.action'),json_extract(value,'$.revision'),?,value,?,? FROM json_each(?) WHERE ${gate}`).bind(workflow.mutationKey+':',row.id,user,now,JSON.stringify(batch),row.id,workflow.mutationKey));
 for(const batch of chunks(plan.touched))statements.push(env.DB.prepare(`UPDATE inventory_serial_units SET status=(SELECT json_extract(value,'$.status') FROM json_each(?) WHERE json_extract(value,'$.id')=inventory_serial_units.id),parent_id=NULL,order_id=CASE WHEN id IN (SELECT json_extract(value,'$.id') FROM json_each(?) WHERE json_extract(value,'$.status')='dispatched') THEN ? ELSE order_id END,revision=revision+1 WHERE id IN (SELECT json_extract(value,'$.id') FROM json_each(?)) AND ${gate}`).bind(JSON.stringify(batch),JSON.stringify(batch),row.id,JSON.stringify(batch),row.id,workflow.mutationKey));
 for(const batch of chunks(plan.units.filter(u=>u.kind==='equipment')))statements.push(env.DB.prepare(`UPDATE inventory_serial_shortages SET active_key=NULL,resolved_at=? WHERE equipment_id IN (SELECT json_extract(value,'$.id') FROM json_each(?)) AND active_key IS NOT NULL AND ${gate}`).bind(now,JSON.stringify(batch),row.id,workflow.mutationKey));
 for(const batch of chunks(plan.borrowed))statements.push(env.DB.prepare(`INSERT INTO inventory_serial_shortages (id,equipment_id,kind,active_key,removed_id,order_id,created_at) SELECT ?||json_extract(value,'$.id'),json_extract(value,'$.equipmentId'),json_extract(value,'$.kind'),json_extract(value,'$.equipmentId')||':'||json_extract(value,'$.kind'),json_extract(value,'$.id'),?,? FROM json_each(?) WHERE ${gate}`).bind(workflow.mutationKey+':',row.id,now,JSON.stringify(batch),row.id,workflow.mutationKey));return statements;
}
export async function serialApi(request,env,url,auth,user){
 allowed(auth,['stock','dispatch','coordinator']);const path=url.pathname.replace('/api/inventory/serial-stock','');
 if(path==='/receipts/preview'||path==='/receipts/apply'){allowed(auth,[]);if(request.method!=='POST')throw new UserError('Método inválido.',405);const b=await body(request);if(path.endsWith('/apply'))return applyReceipt(env,b,user);const p=await receivePlan(env,b);return {id:p.id,counts:p.counts,alreadyImported:p.alreadyImported,rows:p.rows};}
 if(path==='/manual/preview'||path==='/manual/apply'){allowed(auth,['stock']);if(request.method!=='POST')throw new UserError('Método inválido.',405);const b=await body(request);if(path.endsWith('/apply'))return applyReceipt(env,b,user,{manual:true});const p=await receivePlan(env,b,{manual:true});return {id:p.id,counts:p.counts,alreadyImported:p.alreadyImported,rows:p.rows};}
 if(path==='/integrated/preview'||path==='/integrated/apply'){allowed(auth,['stock']);if(request.method!=='POST')throw new UserError('Método inválido.',405);const b=await body(request),plan=await integratedPlan(env,b);if(path.endsWith('/preview'))return {id:plan.signature,counts:plan.p.counts,alreadyImported:plan.p.alreadyImported,name:plan.name};if(b.confirmed!==true||b.previewId!==plan.signature)fail('A entrada mudou. Confira os seriais novamente antes de confirmar.');return applyReceipt(env,{...plan.receipt,previewId:plan.p.id,confirmed:true},user,{manual:true,maxRows:1000,integration:plan.integration});}
 if(path==='/dispatch-preview'&&request.method==='POST'){const b=await body(request),lines=await validateStockLines(env,b.stockLines);return serialDispatchPlan(env,lines,b.unitIds??null);}
 if(path===''&&request.method==='GET'){
  const units=(await all(env,"SELECT u.*,i.name AS item_name,i.sku,i.location,r.filename FROM inventory_serial_units u JOIN inventory_items i ON i.id=u.item_id JOIN inventory_serial_receipts r ON r.id=u.receipt_id WHERE u.status='available' ORDER BY u.kind,u.serial")).map(u=>({...u,payload:JSON.parse(u.payload)}));
  const shortages=await all(env,"SELECT s.*,o.order_ref FROM inventory_serial_shortages s LEFT JOIN client_orders o ON o.id=s.order_id WHERE active_key IS NOT NULL");
  const equipment=units.filter(u=>u.kind==='equipment'),kitParts=new Map();for(const unit of units)if(unit.parent_id&&(unit.kind==='battery'||unit.kind==='charger')){const parts=kitParts.get(unit.parent_id)||new Set();parts.add(unit.kind);kitParts.set(unit.parent_id,parts);}const complete=equipment.filter(e=>kitParts.get(e.id)?.has('battery')&&kitParts.get(e.id)?.has('charger')).length;
  return {units,shortages,trackedItems:(await all(env,'SELECT DISTINCT item_id FROM inventory_serial_units')).map(u=>u.item_id),summary:{complete,incomplete:equipment.length-complete,batteries:units.filter(u=>u.kind==='battery'&&!u.parent_id).length,chargers:units.filter(u=>u.kind==='charger'&&!u.parent_id).length}};
 }
 if(path==='/entries'&&request.method==='GET'){
  const location=url.searchParams.get('location')||'Boreal',q=(url.searchParams.get('q')||'').trim(),offset=Number(url.searchParams.get('offset')||0);if(!['Boreal','Aurora','Boreal Filial ES'].includes(location)||q.length>120||!Number.isSafeInteger(offset)||offset<0)throw new UserError('Filtro inválido.');
  const rows=await all(env,`SELECT r.id,r.date,r.filename,r.mode,COUNT(*) total,SUM(CASE WHEN u.kind='equipment' THEN 1 ELSE 0 END) equipment,SUM(CASE WHEN u.status='dispatched' THEN 1 ELSE 0 END) dispatched,GROUP_CONCAT(DISTINCT CASE WHEN u.kind='equipment' THEN i.name END) models FROM inventory_serial_receipts r JOIN inventory_serial_units u ON u.receipt_id=r.id JOIN inventory_items i ON i.id=u.item_id WHERE i.location=? GROUP BY r.id HAVING (?='' OR r.filename LIKE ? OR MAX(CASE WHEN i.name LIKE ? OR u.serial LIKE ? OR u.seal LIKE ? THEN 1 ELSE 0 END)=1) ORDER BY r.date DESC,r.created_at DESC,r.id DESC LIMIT 51 OFFSET ?`,location,q,'%'+q+'%','%'+q+'%','%'+q+'%','%'+q+'%',offset);return {entries:rows.slice(0,50),hasMore:rows.length>50};
 }
 if(path==='/search-units'&&request.method==='GET'){
  const location=url.searchParams.get('location')||'Boreal',q=(url.searchParams.get('q')||'').trim(),offset=Number(url.searchParams.get('offset')||0);if(!['Boreal','Aurora','Boreal Filial ES'].includes(location)||!q||q.length>120||!Number.isSafeInteger(offset)||offset<0)throw new UserError('Filtro inválido.');
  const like='%'+q+'%';const rows=await all(env,`SELECT u.id,u.serial,u.seal,u.kind,u.status,i.name itemName,r.date entryDate,r.filename entryFilename FROM inventory_serial_units u JOIN inventory_items i ON i.id=u.item_id JOIN inventory_serial_receipts r ON r.id=u.receipt_id WHERE i.location=? AND (u.serial LIKE ? OR u.seal LIKE ?) ORDER BY u.serial,u.id LIMIT 51 OFFSET ?`,location,like,like,offset);return {units:rows.slice(0,50),hasMore:rows.length>50};
 }
 if(path==='/entry-units'&&request.method==='GET'){
  const location=url.searchParams.get('location')||'Boreal',receipt=text(url.searchParams.get('receipt'),'entrada',100),offset=Number(url.searchParams.get('offset')||0);if(!['Boreal','Aurora','Boreal Filial ES'].includes(location)||!Number.isSafeInteger(offset)||offset<0)throw new UserError('Filtro inválido.');const rows=await all(env,`SELECT u.id,u.serial,u.kind,u.status,i.name itemName,i.sku FROM inventory_serial_units u JOIN inventory_items i ON i.id=u.item_id WHERE u.receipt_id=? AND i.location=? ORDER BY CASE u.kind WHEN 'equipment' THEN 0 WHEN 'battery' THEN 1 ELSE 2 END,u.serial,u.id LIMIT 51 OFFSET ?`,receipt,location,offset);return {units:rows.slice(0,50),hasMore:rows.length>50};
 }
 if(path==='/history'&&request.method==='GET'){const id=text(url.searchParams.get('id'),'serial',100);const unit=await env.DB.prepare('SELECT u.*,r.date AS entry_date,r.filename AS entry_filename,r.mode AS entry_mode,i.name AS item_name FROM inventory_serial_units u JOIN inventory_serial_receipts r ON r.id=u.receipt_id JOIN inventory_items i ON i.id=u.item_id WHERE u.id=?').bind(id).first();if(!unit)throw new UserError('Serial não encontrado.',404);const origin=unit.origin_id?await env.DB.prepare('SELECT serial,seal FROM inventory_serial_units WHERE id=?').bind(unit.origin_id).first():null;
  let dispatch=null;const dispatchOrder=unit.status==='dispatched'?(unit.order_id||(await env.DB.prepare("SELECT order_id FROM inventory_serial_events WHERE unit_id=? AND action='dispatch' AND order_id IS NOT NULL ORDER BY created_at DESC,id DESC LIMIT 1").bind(id).first())?.order_id):null;if(dispatchOrder){const row=await env.DB.prepare('SELECT id,order_ref,status,payload,workflow FROM client_orders WHERE id=?').bind(dispatchOrder).first();if(row){const p=JSON.parse(row.payload||'{}'),w=JSON.parse(row.workflow||'{}'),deliveries=w.deliveries||[],matches=shipping=>!!shipping&&((shipping.serialStock?.unitIds||[]).includes(unit.id)||(unit.kind==='equipment'&&(shipping.equipmentSerials||[]).some(e=>norm(String(e.serial||''))===unit.serial_key))),delivery=[...deliveries].reverse().find(d=>matches(d.shipping))||(row.status==='completed'&&matches(w.shipping)&&deliveries.length?deliveries.at(-1):null),current=matches(w.shipping)&&row.status!=='completed'&&!delivery?w.shipping:null,months=w.warrantyMonths??p.warrantyMonths??null,start=current?null:(delivery?.receivedAt||(!deliveries.length&&row.status==='completed'?(w.receivedAt||[...(w.events||[])].reverse().find(e=>e.action==='stock_complete'&&e.receivedAt)?.receivedAt):null)||null);let end=null;if(start&&Number.isSafeInteger(months)&&months>=0){try{end=w.warrantyUntil&&deliveries.length<=1?w.warrantyUntil:addMonths(start,months);}catch{end=null;}}const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo'}).format(new Date());dispatch={orderNumber:row.order_ref||p.number||null,client:p.snapshot?.client||null,project:p.snapshot?.project||null,batch:current?.billingBatch||delivery?.number||null,dispatchDate:(current?w.dispatchAt:null)||delivery?.dispatchAt||(!deliveries.length?w.dispatchAt:null)||null,warranty:{months:Number.isSafeInteger(months)&&months>=0?months:null,start,end,status:months===0?'none':!Number.isSafeInteger(months)?'unknown':!start||!end?'pending':today<start?'pending':today<=end?'active':'expired'}};}}
  return {unit:{...unit,payload:JSON.parse(unit.payload)},origin,dispatch,events:(await all(env,"SELECT e.*,o.order_ref,json_extract(o.payload,'$.snapshot.client') client,json_extract(o.payload,'$.snapshot.project') project,json_extract(o.workflow,'$.dispatchAt') dispatch_date FROM inventory_serial_events e LEFT JOIN client_orders o ON o.id=e.order_id WHERE e.unit_id=? ORDER BY e.created_at,e.id",id)).map(e=>({...e,payload:JSON.parse(e.payload)}))};}
 if(path==='/replenish'&&request.method==='POST'){
  allowed(auth,['stock']);const b=await body(request),equipment=await env.DB.prepare('SELECT * FROM inventory_serial_units WHERE id=?').bind(text(b.equipmentId,'equipamento',100)).first(),accessory=await env.DB.prepare('SELECT * FROM inventory_serial_units WHERE id=?').bind(text(b.accessoryId,'acessório',100)).first();
  if(!equipment||equipment.kind!=='equipment'||equipment.status!=='available'||!accessory||!['battery','charger'].includes(accessory.kind)||accessory.status!=='available'||accessory.parent_id)fail('Equipamento ou acessório indisponível. Atualize a lista.');
  if(equipment.revision!==b.equipmentRevision||accessory.revision!==b.accessoryRevision)fail('O kit mudou. Atualize a lista.');const data=JSON.parse(equipment.payload);if(accessory.item_id!==data[accessory.kind+'ItemId'])throw new UserError('Acessório incompatível com o modelo ou condição deste kit.');
  if(await env.DB.prepare("SELECT id FROM inventory_serial_units WHERE parent_id=? AND kind=? AND status='available'").bind(equipment.id,accessory.kind).first())fail('Este componente já está vinculado ao kit.');
  const now=new Date().toISOString(),operation=crypto.randomUUID(),statements=[];for(const u of [equipment,accessory])statements.push(env.DB.prepare("INSERT INTO inventory_serial_events VALUES (?,?,'replenish',?,NULL,?,?,?)").bind(operation+':'+u.id,u.id,u.revision,JSON.stringify({equipmentSerial:equipment.serial,accessorySerial:accessory.serial,kind:accessory.kind,equipmentId:equipment.id,accessoryId:accessory.id}),user,now));
  statements.push(env.DB.prepare('UPDATE inventory_serial_units SET parent_id=?,revision=revision+1 WHERE id=?').bind(equipment.id,accessory.id),env.DB.prepare('UPDATE inventory_serial_units SET revision=revision+1 WHERE id=?').bind(equipment.id),env.DB.prepare('UPDATE inventory_serial_shortages SET active_key=NULL,replacement_id=?,resolved_at=? WHERE active_key=?').bind(accessory.id,now,equipment.id+':'+accessory.kind));try{await env.DB.batch(statements);}catch(e){if(/serial_|UNIQUE/.test(String(e)))fail('O kit mudou em outra sessão. Atualize a lista.');throw e;}return {replenished:true};
 }
 throw new UserError('Operação de seriais não encontrada.',404);
}
