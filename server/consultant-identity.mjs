// Aliases explicitly identified as the same consultants by the administrator.
export const consultantKey=value=>{const key=String(value||'').normalize('NFC').trim().toLocaleLowerCase('pt-BR').replace(/\s+/g,' ');if(['nicholas','nicholas penha','nicholas resende penha'].includes(key))return 'nicholas';if(['rodrigo','ceo'].includes(key))return 'rodrigo';return key;};
export const sameConsultant=(a,b)=>!!consultantKey(a)&&consultantKey(a)===consultantKey(b);
