import {UserError} from './email.mjs';

export function remainingItems(payload,workflow){
 return payload.items.map((item,index)=>({...item,quantity:Math.max(0,item.quantity-(workflow.deliveries||[]).reduce((n,d)=>n+(d.quantities?.[index]||0),0))}));
}
export function shipmentItems(payload,workflow){return payload.items.map((item,index)=>({...item,quantity:workflow.batchItems?.[index]??item.quantity}));}
export function selectShipment(payload,workflow,quantities){
 const remaining=remainingItems(payload,workflow);
 if(quantities===undefined)quantities=remaining.map(item=>item.quantity);
 if(!Array.isArray(quantities)||quantities.length!==remaining.length||quantities.some((q,i)=>!Number.isSafeInteger(q)||q<0||q>remaining[i].quantity)||!quantities.some(q=>q>0))throw new UserError('Informe as quantidades desta remessa, sem ultrapassar o saldo pendente.');
 return quantities;
}
export const pendingBillings=workflow=>(workflow.billings||[]).filter(b=>b.status==='pending');
export async function accountingDocument(env,orderId,file,kind){
 if(!file)return null;
 if(typeof file.name!=='string'||file.name.length>180||typeof file.data!=='string'||file.data.length>Math.ceil(15*1024*1024/3)*4)throw new UserError('Anexe um PDF ou XML de até 15 MB.');
 let bytes;try{const length=file.data.length, padding=file.data.endsWith('==')?2:file.data.endsWith('=')?1:0;if(length%4)throw new Error('base64');bytes=new Uint8Array(length/4*3-padding);let offset=0;for(let i=0;i<length;i+=262144){const chunk=atob(file.data.slice(i,i+262144));for(let j=0;j<chunk.length;j++)bytes[offset++]=chunk.charCodeAt(j);}}catch{throw new UserError('Arquivo inválido.');}
 const head=new TextDecoder().decode(bytes.slice(0,200)).trim(),pdf=head.startsWith('%PDF-'),xml=/^(<\?xml|<\w)/.test(head);
 if(!bytes.length||bytes.length>15*1024*1024||!pdf&&!xml||kind==='contract'&&!pdf)throw new UserError('Use PDF para contrato e PDF ou XML para nota fiscal, até 15 MB por arquivo.');
 const id=crypto.randomUUID(),key=`order-documents/${orderId}/${id}`,doc={id,key,name:file.name.replace(/[\x00-\x1f]/g,''),type:pdf?'application/pdf':'application/xml',size:bytes.length};
 await env.BUCKET.put(key,bytes,{httpMetadata:{contentType:doc.type}});return doc;
}
export async function downloadOrderDocument(env,id,documentId,auth){
 const row=await env.DB.prepare('SELECT * FROM client_orders WHERE id=?').bind(id).first();if(!row)throw new UserError('Pedido não encontrado.',404);
 const payload=JSON.parse(row.payload),workflow=JSON.parse(row.workflow||'{}');
 if(!['admin','executive-director','coordinator','stock','maintenance','accounting','dispatch','commercial'].includes(auth.role)||auth.role==='commercial'&&payload.snapshot.consultant.toLocaleLowerCase('pt-BR')!==auth.consultantName.toLocaleLowerCase('pt-BR'))throw new UserError('Seu perfil não permite acessar este documento.',403);
 const doc=[...(workflow.billings||[]),...(workflow.amendments||[]).flatMap(a=>a.billings||[])].flatMap(b=>[b.invoiceFile,b.contractFile]).find(d=>d?.id===documentId);if(!doc)throw new UserError('Documento não encontrado.',404);
 const object=await env.BUCKET.get(doc.key);if(!object)throw new UserError('Documento indisponível.',404);
 return new Response(object.body,{headers:{'Content-Type':doc.type,'Content-Disposition':`attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
