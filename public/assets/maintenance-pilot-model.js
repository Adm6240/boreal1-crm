(function(root){'use strict';
const weights={budget:2,closure:3};
function days(from,to){let n=0;for(let d=new Date(from+'T12:00:00Z');d.toISOString().slice(0,10)<=to;d.setUTCDate(d.getUTCDate()+1)){if(![0,6].includes(d.getUTCDay()))n++;}return n;}
function summarize(rows,{from,to,technician='',kind='',daysByTech={},referenceDays=days(from,to)}){
 const seen=new Set(),filtered=rows.filter(r=>{const day=r.occurredAt.slice(0,10);if(seen.has(r.id)||!weights[r.kind]||day<from||day>to||technician&&r.technician!==technician||kind&&r.kind!==kind)return false;seen.add(r.id);return true;});
 const groups=new Map();for(const r of filtered){let t=groups.get(r.technician);if(!t){t={technician:r.technician,budget:0,closure:0,total:0,points:0,os:new Set()};groups.set(r.technician,t);}t[r.kind]++;t.total++;t.points+=weights[r.kind];t.os.add(r.os);}
 function amount(kind){const rr=filtered.filter(r=>r.kind===kind),known=rr.filter(r=>Number.isSafeInteger(r.amountCents));return {cents:known.reduce((n,r)=>n+r.amountCents,0),known:known.length,missing:rr.length-known.length};}
 const technicians=[...groups.values()].map(t=>{const d=Object.hasOwn(daysByTech,t.technician)?daysByTech[t.technician]:referenceDays;return {...t,os:t.os.size,days:d,adjusted:Object.hasOwn(daysByTech,t.technician),average:d>0?t.total/d:null,attainment:d>0?t.total/(d*15)*100:null};}).sort((a,b)=>b.total-a.total||a.technician.localeCompare(b.technician));
 return {rows:filtered,technicians,total:filtered.length,budget:filtered.filter(r=>r.kind==='budget').length,closure:filtered.filter(r=>r.kind==='closure').length,points:filtered.reduce((n,r)=>n+weights[r.kind],0),os:new Set(filtered.map(r=>r.os)).size,referenceDays,amounts:{budget:amount('budget'),closure:amount('closure')}};
}
const api={days,summarize};if(typeof module!=='undefined'&&module.exports)module.exports=api;root.BorealPilotModel=api;
})(typeof window!=='undefined'?window:globalThis);
