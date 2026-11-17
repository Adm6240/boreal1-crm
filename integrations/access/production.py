"""Normalize the local Access snapshot. No network or database writes."""
from collections import defaultdict
from bisect import bisect_right
from datetime import date
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re

def serial(value):
    return str(value or '').strip().upper()

def text(value, limit=500):
    return str(value or '').strip()[:limit]

def day(value):
    try:
        d=date.fromisoformat(str(value)[:10])
        return d.isoformat() if 1900 <= d.year <= 2100 else None
    except (ValueError, TypeError): return None

def cents(value):
    try:
        if value is None: return None
        v=(Decimal(str(value))*100).quantize(Decimal('1'),rounding=ROUND_HALF_UP)
        return int(v) if v.is_finite() and abs(v)<=1000000000 else None
    except (ValueError, InvalidOperation, OverflowError): return None

def enrich(data):
    models={str(r['Código']):text(r['Tipo_Modelo']) for r in data.get('models',[])}
    equipment=defaultdict(set)
    for r in data.get('equipment',[]):
        try: months=int(r.get('Garantia_Venda') or 0)
        except (TypeError,ValueError): months=0
        equipment[serial(r['Num_Serie'])].add((models.get(str(r.get('Código_Tipo_modelo')),''),day(r.get('Data_Venda')),max(0,min(1200,months))))
    prices=defaultdict(set)
    for r in data.get('prices',[]):
        if r.get('Serviço') is not None: prices[serial(r['Part Number'])].add(bool(r['Serviço']))
    receipts=[]; by_serial=defaultdict(list)
    for r in data['rows']:
        if r['serviceType']!='receipt': continue
        key=serial(r.get('serial'));r['serial']=text(key)
        variants=equipment.get(key,set()); model_names={v[0] for v in variants};sold={v[1] for v in variants};warranties={v[2] for v in variants}
        r['equipment']=next(iter(model_names)) if len(model_names)==1 else ''
        r['soldDate']=next(iter(sold)) if len(sold)==1 else None
        r['warrantyMonths']=next(iter(warranties)) if len(warranties)==1 else 0
        r['defect']=text(r.get('defect'));r['partsValueCents']=0;r['partsLines']=0;r['unclassifiedParts']=0;r['misuse']=False
        for part in r.pop('parts',[]):
            pn=serial(part.get('pn'));r['misuse'] |= part.get('misuse') is True
            if not pn: continue
            flags=prices.get(pn,set())
            if flags=={False}:
                value=cents(part.get('value'));r['partsLines']+=1
                if value is None:r['unclassifiedParts']+=1
                else:r['partsValueCents']+=value
            elif flags!={True}:r['unclassifiedParts']+=1
        if abs(r['partsValueCents'])>1000000000:raise ValueError('Soma de pecas acima do limite por OS.')
        r['entryDate']=day(r.get('entryDate'))
        r['nextEntryDate']=None
        receipts.append(r)
        digits=''.join(c for c in key if c.isdigit())
        valid=bool(key and len(key)>=4 and key not in {'SEM SERIAL','NAO INFORMADO','NÃO INFORMADO'} and not (len(digits)>=6 and len(set(digits))==1))
        r['serialUsable']=valid
        if valid and r['entryDate']:by_serial[key].append(r)
    for group in by_serial.values():
        group.sort(key=lambda r:(r['entryDate'],r['number']))
        dates=[r['entryDate'] for r in group]
        for r in group:
            closed=day(r.get('closureDate'))
            if closed:
                i=bisect_right(dates,closed)
                if i<len(group):r['nextEntryDate']=dates[i]
    receipt_map={r['number']:r for r in receipts}
    for r in data['rows']:
        if r['serviceType']!='receipt':r['equipment']=receipt_map.get(r['number'],{}).get('equipment','')
    return data
