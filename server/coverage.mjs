const categories=new Set(['Impressora móvel','Impressora de mesa','Coletor de dados','Outro equipamento']);
const knownBrands=['Bixolon','Zebra','Urovo'];

export function brandFor(item){
  const supplied=String(item.brand||'').trim();
  const known=knownBrands.find(name=>new RegExp(`\\b${name}\\b`,'i').test(supplied||item.description||''));
  return known||supplied||'Não informada';
}

export function categoryFor(item){
  if(categories.has(item.category))return item.category;
  const model=String(item.description||'').toUpperCase();
  if(/\b(?:XM7|SPP|ZQ[- ]?[0-9]|RW[- ]?[0-9])[-\w]*/.test(model))return 'Impressora móvel';
  if(/\b(?:XD|SRP|ZD|ZT)[- ]?[0-9][-\w]*/.test(model))return 'Impressora de mesa';
  if(/\b(?:TC|MC|CT|DT|RT|ET)[- ]?[0-9][-\w]*/.test(model))return 'Coletor de dados';
  return 'Outro equipamento';
}

export async function listCoverage(env){
  const rows=await env.DB.prepare("SELECT payload,workflow,status FROM client_orders WHERE status IN ('dispatched','completed') OR (status!='cancelled' AND json_array_length(workflow,'$.deliveries')>0)").all();
  const entries=[];
  for(const row of rows.results||[]){
    let order;try{order=JSON.parse(row.payload);}catch{continue;}
    const state=String(order.delivery?.state||'').toUpperCase(),city=String(order.delivery?.city||'').trim();
    if(!/^[A-Z]{2}$/.test(state)||!city||!Array.isArray(order.items))continue;
    const workflow=JSON.parse(row.workflow||'{}');
    for(const [index,original] of order.items.entries()){
      const item={...original};if(workflow.deliveries?.length)item.quantity=workflow.deliveries.reduce((n,d)=>n+(d.quantities?.[index]||0),0)+(row.status==='dispatched'?(workflow.batchItems?.[index]||0):0);else if(row.status==='dispatched'&&workflow.batchItems)item.quantity=workflow.batchItems[index];
      if(item.kind!=='equipment'||!Number.isSafeInteger(item.quantity)||item.quantity<1)continue;
      entries.push({state,city,brand:brandFor(item),category:categoryFor(item),quantity:item.quantity});
    }
  }
  return {entries};
}
