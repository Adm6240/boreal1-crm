import {UserError} from './email.mjs';
import {calendarDate,addMonths} from './maintenance.mjs';

// A suffix belongs to a specific original number; unrelated orders are never renumbered.
export function nextLinkedReference(original, references){
 if(typeof original!=='string'||!original.trim())throw new UserError('O pedido original precisa ter um número antes de criar uma movimentação vinculada.',409);
 const prefix=original.trim()+'-';let highest=0;
 for(const reference of references){if(typeof reference!=='string'||!reference.startsWith(prefix))continue;const suffix=reference.slice(prefix.length);if(!/^[1-9]\d*$/.test(suffix))continue;const number=Number(suffix);if(Number.isSafeInteger(number))highest=Math.max(highest,number);}
 if(highest>=999999)throw new UserError('Limite de movimentações vinculadas atingido.',409);
 return prefix+(highest+1);
}

export function linkedCharge(type,quantity,unitMonthly,months){
 if(!['backup','addendum'].includes(type))throw new UserError('Selecione backup ou aditivo.');
 if(!Number.isSafeInteger(quantity)||quantity<1||quantity>100000)throw new UserError('Informe a quantidade de equipamentos.');
 if(type==='backup')return {monthly:0,total:0};
 if(!Number.isSafeInteger(months)||months<1||months>1200||typeof unitMonthly!=='number'||!Number.isFinite(unitMonthly)||unitMonthly<0||Math.abs(unitMonthly*100-Math.round(unitMonthly*100))>1e-6)throw new UserError('Confira o valor mensal e o prazo do aditivo.');
 const monthly=Math.round(unitMonthly*100)*quantity,total=monthly*months;if(!Number.isSafeInteger(monthly)||!Number.isSafeInteger(total)||total>1e14)throw new UserError('Confira os valores do aditivo.');
 return {monthly:monthly/100,total:total/100};
}

// The addendum signature and the physical delivery are independent events.
export function linkedDates(type,signatureDate,deliveredAt,warrantyMonths){
 if(!['backup','addendum'].includes(type))throw new UserError('Selecione backup ou aditivo.');
 const effectiveAt=type==='addendum'?calendarDate(signatureDate):null;
 if(!deliveredAt)return {effectiveAt,warrantyStart:null,warrantyEnd:null};
 const warrantyStart=calendarDate(deliveredAt);
 if(!Number.isSafeInteger(warrantyMonths)||warrantyMonths<0||warrantyMonths>120)throw new UserError('Informe a garantia em meses.');
 return {effectiveAt,warrantyStart,warrantyEnd:addMonths(warrantyStart,warrantyMonths)};
}
