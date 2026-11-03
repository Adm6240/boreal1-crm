(function(root){
 const norm=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const isCover=item=>item?.kind!=='equipment'&&/\bcapa\b|\bcover\b/.test(norm(item?.name));
 const received=(part,item)=>typeof part.entryIncluded==='boolean'?part.entryIncluded:!isCover(item);
 function capacity(parts,catalog){return parts.length?Math.min(...parts.map(part=>{const item=catalog.get(part.itemId);return !item||item.verificationStatus==='pending'?NaN:Math.floor(Math.max(0,Number(item.balance)||0)/part.quantity);})):0;}
 root.BorealKitComposition={isCover,received,capacity};
})(globalThis);
