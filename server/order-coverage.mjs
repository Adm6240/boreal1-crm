import {UserError} from './email.mjs';
export function orderCoverage(order={}){
 return {misuseSla:typeof order.misuseSla==='boolean'?order.misuseSla:null,misuseSlaPeriod:order.misuseSla===true?order.misuseSlaPeriod||'':'',pickupReturn:typeof order.pickupReturn==='boolean'?order.pickupReturn:null};
}
export function validateOrderCoverage(body){
 const result={};
 if(body.misuseSla!==undefined){
  if(typeof body.misuseSla!=='boolean')throw new UserError('Selecione Sim ou Não para SLA de Mau uso.');
  result.misuseSla=body.misuseSla;
  if(body.misuseSla&&(typeof body.misuseSlaPeriod!=='string'||!body.misuseSlaPeriod.trim()||body.misuseSlaPeriod.length>120))throw new UserError('Informe o período do SLA de Mau uso (até 120 caracteres).');
  result.misuseSlaPeriod=body.misuseSla?body.misuseSlaPeriod.trim():'';
 }else if(body.misuseSlaPeriod!==undefined)throw new UserError('Selecione Sim ou Não para SLA de Mau uso.');
 if(body.pickupReturn!==undefined){if(typeof body.pickupReturn!=='boolean')throw new UserError('Selecione Sim ou Não para Leva e Trás.');result.pickupReturn=body.pickupReturn;}
 return result;
}
