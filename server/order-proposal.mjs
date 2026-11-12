import {UserError,limitedBody,digest} from './email.mjs';
import {requireClient} from './security.mjs';
import {orderData} from './orders.mjs';

const maxSize=15*1024*1024;
const key=(orderId,documentId)=>`order-proposals/${orderId}/${documentId}.pdf`;
const norm=value=>String(value||'').trim().normalize('NFC').toLocaleLowerCase('pt-BR');

export async function orderProposal(request,env,id,actor){
 const row=await env.DB.prepare('SELECT * FROM client_orders WHERE id=?').bind(id).first();
 if(!row)throw new UserError('Pedido não encontrado.',404);
 const payload=JSON.parse(row.payload),workflow=JSON.parse(row.workflow||'{}');
 if(!['admin','coordinator','commercial','stock','maintenance','accounting','dispatch','ceo'].includes(actor.role))throw new UserError('Seu perfil não permite acessar a proposta.',403);
 if(actor.role==='commercial'){
  await requireClient(env,actor,row.client_id);
  if(norm(payload.snapshot.consultant)!==norm(actor.consultantName))throw new UserError('Você só pode acessar propostas dos seus pedidos.',403);
 }
 const proposal=workflow.proposal;
 if(request.method==='GET'){
  if(!proposal)throw new UserError('Este pedido ainda não possui proposta PDF.',404);
  const object=await env.BUCKET.get(key(id,proposal.id));
  if(!object)throw new UserError('A proposta está temporariamente indisponível. Tente novamente.',503);
  return new Response(object.body,{headers:{'Content-Type':'application/pdf','Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(proposal.name).replace(/'/g,'%27')}`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}});
 }
 if(request.method!=='PUT')throw new UserError('Método não permitido.',405);
 if(!['admin','coordinator','commercial','ceo'].includes(actor.role))throw new UserError('Somente o Comercial, a coordenação e a administração podem anexar propostas.',403);
 if(request.headers.get('content-type')?.split(';')[0]!=='application/pdf')throw new UserError('Anexe um arquivo PDF.',415);
 let name;try{name=decodeURIComponent(request.headers.get('x-file-name')||'');}catch{throw new UserError('Nome do arquivo inválido.');}
 if(!name||name.length>180||!name.toLowerCase().endsWith('.pdf')||/[\x00-\x1f\x7f\\/]/.test(name))throw new UserError('Selecione um PDF com nome de até 180 caracteres.');
 const revision=Number(request.headers.get('x-order-revision'));
 if(!Number.isSafeInteger(revision)||revision<1)throw new UserError('Reabra o pedido antes de anexar a proposta.');
 const bytes=new Uint8Array(await limitedBody(request,maxSize)),head=new TextDecoder().decode(bytes.slice(0,16)),tail=new TextDecoder().decode(bytes.slice(-2048));
 if(!/^%PDF-(?:1\.[0-9]|2\.0)/.test(head)||!tail.includes('%%EOF'))throw new UserError('O arquivo não é um PDF válido. Exporte a proposta em PDF e tente novamente.');
 const hash=await digest(bytes);
 if(proposal){if(proposal.sha256===hash)return Response.json({order:orderData(row)});throw new UserError('Este pedido já possui uma proposta PDF preservada. O arquivo existente não será substituído.',409);}
 if(row.revision!==revision)throw new UserError('O pedido foi atualizado. Reabra-o antes de anexar a proposta.',409);
 const document={id:crypto.randomUUID(),name,size:bytes.length,sha256:hash,uploadedAt:new Date().toISOString(),uploadedById:actor.id,uploadedBy:actor.name||actor.consultantName||actor.id};
 const objectKey=key(id,document.id);
 await env.BUCKET.put(objectKey,bytes,{httpMetadata:{contentType:'application/pdf'}});
 // The object is durable before its reference is committed. Existing proposal
 // references are never overwritten; stage transitions share the revision lock.
 // If the database result is uncertain, retain the object rather than risk
 // removing a document whose reference was committed.
 const updated=await env.DB.prepare("UPDATE client_orders SET workflow=json_set(workflow,'$.proposal',json(?)),revision=revision+1,updated_by=?,updated_at=? WHERE id=? AND revision=? AND json_extract(workflow,'$.proposal') IS NULL RETURNING *").bind(JSON.stringify(document),actor.authId||actor.id,document.uploadedAt,id,revision).first();
 if(!updated){
  await env.BUCKET.delete(objectKey);
  const latest=await env.DB.prepare('SELECT * FROM client_orders WHERE id=?').bind(id).first();
  if(latest&&JSON.parse(latest.workflow||'{}').proposal?.sha256===hash)return Response.json({order:orderData(latest)});
  throw new UserError('O pedido mudou durante o envio. Reabra-o para conferir a proposta.',409);
 }
 return Response.json({order:orderData(updated)}, {status:201});
}
