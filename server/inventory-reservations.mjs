// Reservations belong to active orders and automatically cease when dispatched or cancelled.
export const reservedForItem=`COALESCE((SELECT SUM(CAST(json_extract(j.value,'$.quantity') AS INTEGER)) FROM client_orders o,json_each(o.workflow,'$.stockReservation.lines') j WHERE o.status NOT IN ('cancelled','dispatched','completed') AND json_extract(j.value,'$.itemId')=i.id),0)`;
export function reservationGuard(env,lines,excludeOrder=''){
 return lines.map(line=>env.DB.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM inventory_items i WHERE i.id=? AND i.balance-COALESCE((SELECT SUM(CAST(json_extract(j.value,'$.quantity') AS INTEGER)) FROM client_orders o,json_each(o.workflow,'$.stockReservation.lines') j WHERE o.status NOT IN ('cancelled','dispatched','completed') AND o.id<>? AND json_extract(j.value,'$.itemId')=i.id),0)>=?) THEN 1 ELSE json('stock_reservation_conflict') END`).bind(line.itemId,excludeOrder,line.quantity));
}
export function allReservationsGuard(env){return env.DB.prepare(`SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM inventory_items i WHERE i.balance<${reservedForItem}) THEN 1 ELSE json('stock_reservation_conflict') END`);}
export function sameReservedLines(a,b){return a.length===b.length&&a.every(x=>b.some(y=>x.itemId===y.itemId&&x.quantity===y.quantity));}
