import {UserError} from './email.mjs';
export function orderCoverage(order={}){
 return {hasSla:typeof order.hasSla==='boolean'?order.hasSla:null,slaPeriod:typeof order.slaPeriod==='string'?order.slaPeriod:'',slaResponseTime:order.slaResponseTime??null,slaNotes:typeof order.slaNotes==='string'?order.slaNotes:'',misuseSla:typeof order.misuseSla==='boolean'?order.misuseSla:null,misuseSlaPeriod:order.misuseSla===true?order.misuseSlaPeriod||'':'',pickupReturn:typeof order.pickupReturn==='boolean'?order.pickupReturn:null};
}
export function validateOrderCoverage(body){
 const result={};
 if(body.hasSla!==undefined){if(typeof body.hasSla!=='boolean')throw new UserError('Selecione Sim ou Não para Possui SLA.');result.hasSla=body.hasSla;if(!body.hasSla)return result;}
 if(body.misuseSla!==undefined){
  if(typeof body.misuseSla!=='boolean')throw new UserError('Selecione Sim ou Não para SLA de Mau uso.');
  result.misuseSla=body.misuseSla;
  if(body.misuseSla&&body.misuseSlaPeriod!==undefined&&(typeof body.misuseSlaPeriod!=='string'||!body.misuseSlaPeriod.trim()||body.misuseSlaPeriod.length>120))throw new UserError('Informe o período do SLA de Mau uso (até 120 caracteres).');
  if(body.misuseSlaPeriod!==undefined||body.misuseSla===false)result.misuseSlaPeriod=body.misuseSla?body.misuseSlaPeriod.trim():'';
 }else if(body.misuseSlaPeriod!==undefined)throw new UserError('Selecione Sim ou Não para SLA de Mau uso.');
 if(body.pickupReturn!==undefined){if(typeof body.pickupReturn!=='boolean')throw new UserError('Selecione Sim ou Não para Leva e Trás.');result.pickupReturn=body.pickupReturn;}
 for(const [key,label,max] of [['slaPeriod','Período do SLA',120],['slaNotes','Observações do SLA',2000]]){
  if(body[key]!==undefined){if(typeof body[key]!=='string'||body[key].length>max)throw new UserError(label+': informe até '+max+' caracteres.');result[key]=body[key].trim();}
 }
 if(body.slaResponseTime!==undefined){
  const deadline=body.slaResponseTime;
  if(deadline!==null&&(!deadline||typeof deadline!=='object'||Array.isArray(deadline)||typeof deadline.value!=='number'||!Number.isFinite(deadline.value)||deadline.value<=0||deadline.value>100000||Math.abs(deadline.value*100-Math.round(deadline.value*100))>1e-6||!['hours','days'].includes(deadline.unit)))throw new UserError('Informe um prazo de atendimento positivo em horas ou dias.');
  result.slaResponseTime=deadline===null?null:{value:deadline.value,unit:deadline.unit};
 }
 return result;
}
