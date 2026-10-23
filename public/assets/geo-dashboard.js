// Keep dispatched-equipment totals in the overview; maps live in Market Analysis.
const geoEscape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
let geoEntries=[],geoLoaded=false,geoLoadVersion=0;
const currentBrand=()=>document.getElementById('brandFilter').value;
const currentEquipment=()=>document.getElementById('equipmentFilter').value;
function filteredEquipment(state='Todos',brand=currentBrand()){
  return geoEntries.filter(entry=>(state==='Todos'||entry.state===state)&&(brand==='Todas'||entry.brand===brand)&&(currentEquipment()==='Todos'||entry.category===currentEquipment()));
}
const sumEquipment=entries=>entries.reduce((total,entry)=>total+entry.quantity,0);
function updateGeoKpis(){
  const state=document.getElementById('stateFilter').value,entries=filteredEquipment(state),states=new Set(entries.map(entry=>entry.state));
  document.getElementById('kpiClients').textContent=geoLoaded?sumEquipment(entries).toLocaleString('pt-BR'):'—';
  document.getElementById('kpiStates').textContent=geoLoaded?`${states.size} ${states.size===1?'estado com despacho':'estados com despacho'}`:'Cobertura indisponível';
}
async function refreshGeo(){
  const version=++geoLoadVersion;
  try{
    const response=await fetch('/api/coverage',{credentials:'same-origin'});if(!response.ok)throw new Error('coverage');const data=await response.json();if(version!==geoLoadVersion)return;
    geoEntries=Array.isArray(data.entries)?data.entries:[];geoLoaded=true;
    const brandSelect=document.getElementById('brandFilter'),selected=brandSelect.value;
    brandSelect.innerHTML='<option>Todas</option>'+[...new Set(['Bixolon','Zebra',...geoEntries.map(entry=>entry.brand)])].map(brand=>`<option value="${geoEscape(brand)}">${geoEscape(brand)}</option>`).join('');
    brandSelect.value=selected;
  }catch{if(version!==geoLoadVersion)return;geoLoaded=false;}
  updateGeoKpis();
}
window.BorealGeo={refresh:refreshGeo,updateKpis:updateGeoKpis};
document.getElementById('brandFilter').onchange=updateGeoKpis;
document.getElementById('equipmentFilter').onchange=updateGeoKpis;
document.getElementById('stateFilter').onchange=()=>{renderDashboard();updateGeoKpis()};
document.getElementById('clearFilters').onclick=()=>{for(const id of ['brandFilter','equipmentFilter','stateFilter','segmentFilter'])document.getElementById(id).value=id==='brandFilter'?'Todas':'Todos';document.getElementById('ownerFilter').value='Todos os consultores';document.getElementById('periodFilter').value='Este trimestre';renderDashboard();updateGeoKpis()};
document.addEventListener('boreal:view',event=>{if(event.detail==='overview')refreshGeo()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&document.getElementById('overview').classList.contains('active'))refreshGeo()});
setInterval(()=>{if(document.visibilityState==='visible'&&document.getElementById('overview').classList.contains('active'))refreshGeo()},30000);
refreshGeo();
