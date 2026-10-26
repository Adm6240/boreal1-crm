(function(root){
 const text=value=>String(value??'').trim();
 const normalized=value=>text(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
 const id=value=>text(value).replace(/\.0$/,'');
 const yes=value=>['sim','yes','true','1'].includes(normalized(value));
 function parse(source){
  if(!Array.isArray(source)||!source.length)throw new Error('A planilha de notas está vazia.');
  const headers=new Set(Object.keys(source[0]).map(normalized));
  if(!headers.has('id')||!headers.has('conteudo'))throw new Error('Selecione a exportação de Notas do Pipedrive, com as colunas ID e Conteúdo.');
  const seen=new Set();
  return source.map((original,index)=>{
   const row=new Map(Object.entries(original).map(([key,value])=>[normalized(key),value])),get=key=>row.get(normalized(key));
   const key=id(get('ID'));if(!/^\d+$/.test(key))throw new Error(`Linha ${index+2}: confira o ID da nota.`);
   if(seen.has(key))throw new Error(`ID de nota repetido no arquivo: ${key}. Confira a planilha antes de importar.`);seen.add(key);
   return {line:index+2,id:key,html:text(get('Conteúdo')),organization:text(get('Organização')),organizationId:id(get('ID da organização')),person:text(get('Pessoa de contato')),personId:id(get('ID da pessoa de contato')),dealTitle:text(get('Título do negócio')),dealId:id(get('ID do negócio')),author:text(get('Usuário')),addedAt:text(get('Data adicionada')),updatedAt:text(get('Atualizado em')),pinned:['Anotação fixada ao negócio','Anotação fixada à organização','Anotação fixada à pessoa','Anotação fixada ao lead','A anotação está fixada ao projeto'].some(key=>yes(get(key))),original};
  });
 }
 root.BorealNotesParser={parse};
})(globalThis);
