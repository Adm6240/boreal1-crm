(function(root){
 const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const isCover=item=>item?.kind!=='equipment'&&/\bcapa\b|\bcover\b/.test(norm(item?.name));
 const received=(part,item)=>typeof part.entryIncluded==='boolean'?part.entryIncluded:!isCover(item);
 function resolveAtLocation(source,items,location){
  if(!source)return null;
  if((source.location||'Boreal')===location)return source;
  const candidates=items.filter(i=>(i.location||'Boreal')===location&&i.kind===source.kind&&i.condition===source.condition);
  const sameSku=candidates.filter(i=>i.sku===source.sku);if(sameSku.length===1)return sameSku[0];
  const key=v=>norm(v).replace(/[^a-z0-9]/g,'');
  const sameName=candidates.filter(i=>key(i.name)===key(source.name)&&key(i.manufacturer)===key(source.manufacturer));
  return sameName.length===1?sameName[0]:null;
 }
 function capacity(parts,catalog){return parts.length?Math.min(...parts.map(part=>{const item=catalog.get(part.itemId);return !item||item.verificationStatus==='pending'?NaN:Math.floor(Math.max(0,Number(item.balance)||0)/part.quantity);})):0;}
 root.BorealKitComposition={isCover,received,capacity,resolveAtLocation};
})(globalThis);
