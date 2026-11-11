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

// Stream large accounting files into multipart storage without buffering the
// whole PDF in a worker. The receipt binds the upload to this user and order.
export async function stageAccountingDocument(request,env,orderId,actor){
 if(request.method!=='PUT')throw new UserError('Método inválido.',405);
 const row=await env.DB.prepare('SELECT id,revision,status FROM client_orders WHERE id=?').bind(orderId).first();if(!row)throw new UserError('Pedido não encontrado.',404);
 const kind=request.headers.get('x-document-kind'),revision=Number(request.headers.get('x-order-revision')),size=Number(request.headers.get('x-file-size'));let name;try{name=decodeURIComponent(request.headers.get('x-file-name')||'');}catch{throw new UserError('Nome inválido.');}
 if(!['invoice','contract'].includes(kind)||!name||name.length>180||/[\x00-\x1f\x7f/\\]/.test(name)||!Number.isSafeInteger(size)||size<1||size>60*1024*1024)throw new UserError('Selecione um arquivo de até 60 MB.');
 if(revision!==row.revision||row.status==='cancelled')throw new UserError('O pedido foi alterado. Reabra antes de anexar.',409);
 const id=crypto.randomUUID(),key=`order-documents/${orderId}/${id}`,multipart=await env.BUCKET.createMultipartUpload(key),reader=request.body?.getReader();if(!reader){await multipart.abort();throw new UserError('Arquivo ausente.');}
 const partSize=8*1024*1024,parts=[];let buf=new Uint8Array(partSize),used=0,total=0,head=null;
 try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>size)throw new UserError('Tamanho do arquivo não confere.');let pos=0;while(pos<value.length){const count=Math.min(partSize-used,value.length-pos);buf.set(value.subarray(pos,pos+count),used);used+=count;pos+=count;if(used===partSize){if(!head)head=buf.slice(0,200);parts.push(await multipart.uploadPart(parts.length+1,buf));buf=new Uint8Array(partSize);used=0;}}}
 if(total!==size)throw new UserError('Envio incompleto.');if(!head)head=buf.slice(0,Math.min(used,200));const prefix=new TextDecoder().decode(head).trim(),pdf=prefix.startsWith('%PDF-'),xml=/^(<\?xml|<\w)/.test(prefix);if(!pdf&&(!xml||kind==='contract'))throw new UserError('Use PDF para contrato e PDF ou XML para nota fiscal.');if(used)parts.push(await multipart.uploadPart(parts.length+1,buf.subarray(0,used)));await multipart.complete(parts);
 const doc={id,key,name,type:pdf?'application/pdf':'application/xml',size},receipt={doc,kind,orderId,revision,actor:actor.authId||actor.id,createdAt:Date.now()};await env.BUCKET.put(key+'.receipt',JSON.stringify(receipt));return {id};
 }catch(error){try{await multipart.abort();}catch{}await env.BUCKET.delete([key,key+'.receipt']);throw error;}
}
export async function stagedAccountingDocument(env,orderId,id,kind,revision,actor){
 if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))throw new UserError('Arquivo enviado inválido.');const key=`order-documents/${orderId}/${id}`,obj=await env.BUCKET.get(key+'.receipt');if(!obj)throw new UserError('Arquivo não encontrado. Envie novamente.',409);const data=await new Response(obj.body).json();if(data.orderId!==orderId||data.kind!==kind||data.revision!==revision||data.actor!==(actor.authId||actor.id)||Date.now()-data.createdAt>86400000)throw new UserError('Arquivo expirado ou não pertence a este pedido. Envie novamente.',409);if(!await env.BUCKET.get(key))throw new UserError('Arquivo indisponível. Envie novamente.',409);return data.doc;
}
