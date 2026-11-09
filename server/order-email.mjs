const sender='estoque@borealtech.com.br';
const recipient='suporte@borealtech.com.br';
const initialized=new WeakSet();

export const orderEmailEnabled=env=>env.BOREAL_ORDER_EMAIL_ENABLED==='true';
const configured=env=>[env.BOREAL_GRAPH_TENANT_ID,env.BOREAL_GRAPH_CLIENT_ID,env.BOREAL_GRAPH_CLIENT_SECRET].every(value=>typeof value==='string'&&value.length>0);

async function initialize(env){
  if(initialized.has(env.DB))return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS order_email_notifications (
    order_id TEXT PRIMARY KEY, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, sent_at TEXT,
    next_attempt_at TEXT, last_error TEXT
  )`).run();
  initialized.add(env.DB);
}

export function orderEmailMessage(order,origin){
  const company=order.workflow?.company||order.company||'Boreal';
  const lines=[
    `Novo pedido ${order.number} · ${company}`,'',
    `Cliente: ${order.snapshot.client}`,
    `Projeto: ${order.snapshot.project||'Não informado'}`,
    `Consultor: ${order.snapshot.consultant}`,
    `Movimentação: ${order.movement}`,
    'Itens:',
    ...order.items.map(item=>`- ${item.quantity} × ${[item.brand,item.description].filter(Boolean).join(' ')}`),
    '',`Acesse o Workstation: ${origin}`
  ];
  return {subject:`Novo pedido ${order.number} | ${order.snapshot.client}`.slice(0,240),body:lines.join('\n')};
}

async function sendGraph(env,message,fetcher){
  const tenant=env.BOREAL_GRAPH_TENANT_ID,client=env.BOREAL_GRAPH_CLIENT_ID;
  if(!/^[a-f0-9-]{36}$/i.test(tenant)||!/^[a-f0-9-]{36}$/i.test(client))return {status:'blocked',error:'Identificadores do Microsoft 365 inválidos.'};
  let token;
  try{
    const response=await fetcher(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,{
      method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:client,client_secret:env.BOREAL_GRAPH_CLIENT_SECRET,scope:'https://graph.microsoft.com/.default',grant_type:'client_credentials'})
    });
    if(!response.ok)return {status:response.status>=500||response.status===429?'retry':'blocked',error:`Autorização Microsoft: HTTP ${response.status}`};
    token=(await response.json().catch(()=>({}))).access_token;
    if(typeof token!=='string'||!token)return {status:'blocked',error:'Microsoft não retornou token de acesso.'};
  }catch{return {status:'retry',error:'Falha de conexão com a autorização Microsoft.'};}
  try{
    const response=await fetcher(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(sender)}/sendMail`,{
      method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
      body:JSON.stringify({message:{subject:message.subject,body:{contentType:'Text',content:message.body},toRecipients:[{emailAddress:{name:'Suporte | Boreal',address:recipient}}]}})
    });
    if(response.status===202)return {status:'sent'};
    return {status:response.status>=500||response.status===429?'retry':'blocked',error:`Envio Microsoft: HTTP ${response.status}`};
  }catch{
    // An interrupted response might have been accepted by Graph. Do not automatically resend.
    return {status:'review',error:'Resposta do envio incerta; conferir Itens Enviados antes de tentar novamente.'};
  }
}

export async function notifyNewOrder(env,order,origin,fetcher=fetch){
  if(!orderEmailEnabled(env))return {status:'disabled'};
  await initialize(env);
  const now=new Date().toISOString();
  await env.DB.prepare('INSERT INTO order_email_notifications (order_id,status,created_at,updated_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING').bind(order.id,'pending',now,now).run();
  if(!configured(env))return {status:'pending_configuration'};
  const claimed=await env.DB.prepare("UPDATE order_email_notifications SET status='sending', attempts=attempts+1, updated_at=? WHERE order_id=? AND status IN ('pending','retry','blocked') AND (next_attempt_at IS NULL OR next_attempt_at<=?) RETURNING order_id").bind(now,order.id,now).first();
  if(!claimed)return {status:(await env.DB.prepare('SELECT status FROM order_email_notifications WHERE order_id=?').bind(order.id).first())?.status||'pending'};
  const result=await sendGraph(env,orderEmailMessage(order,origin),fetcher);
  const next=result.status==='retry'?new Date(Date.now()+5*60*1000).toISOString():null;
  await env.DB.prepare('UPDATE order_email_notifications SET status=?, updated_at=?, sent_at=?, next_attempt_at=?, last_error=? WHERE order_id=?').bind(result.status,new Date().toISOString(),result.status==='sent'?new Date().toISOString():null,next,result.error||null,order.id).run();
  return result;
}

export async function retryOrderEmails(env,origin,loadOrder,fetcher=fetch){
  if(!orderEmailEnabled(env))return {enabled:false,processed:[]};
  await initialize(env);
  const now=new Date().toISOString();
  const rows=await env.DB.prepare("SELECT order_id FROM order_email_notifications WHERE status IN ('pending','retry','blocked') AND (next_attempt_at IS NULL OR next_attempt_at<=?) ORDER BY created_at LIMIT 10").bind(now).all();
  const processed=[];
  for(const row of rows.results||[]){const order=await loadOrder(row.order_id);if(order)processed.push({orderId:row.order_id,...await notifyNewOrder(env,order,origin,fetcher)});}
  return {enabled:true,processed};
}
