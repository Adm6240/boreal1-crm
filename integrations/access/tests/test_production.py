import unittest,sys,pathlib
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
from production import enrich,cents
class ProductionTests(unittest.TestCase):
 def test_mapping_parts_and_returns(self):
  rows=[{'id':'1:receipt','number':'1','serviceType':'receipt','serial':' ab-123 ','entryDate':'2026-01-01','closureDate':'2026-01-31','parts':[{'pn':'labour','value':'100','misuse':False},{'pn':'part','value':'10.255','misuse':True},{'pn':'unknown','value':'99'}]}, {'id':'2:receipt','number':'2','serviceType':'receipt','serial':'AB-123','entryDate':'2026-04-29','parts':[]},{'id':'1:closure','number':'1','serviceType':'closure'}]
  d=enrich({'rows':rows,'equipment':[{'Num_Serie':'AB-123','Código_Tipo_modelo':1,'Data_Venda':'2025-01-01','Garantia_Venda':12}],'models':[{'Código':1,'Tipo_Modelo':'Printer'}],'prices':[{'Part Number':'labour','Serviço':True},{'Part Number':'part','Serviço':False}]})
  r=d['rows'][0];self.assertEqual(r['equipment'],'Printer');self.assertEqual(r['partsValueCents'],1026);self.assertEqual(r['partsLines'],1);self.assertEqual(r['unclassifiedParts'],1);self.assertTrue(r['misuse']);self.assertEqual(r['nextEntryDate'],'2026-04-29');self.assertEqual(d['rows'][2]['equipment'],'Printer');self.assertNotIn('parts',r)
 def test_conflicting_model_and_placeholder_serial_not_linked(self):
  d=enrich({'rows':[{'number':'1','serviceType':'receipt','serial':'RV111111111111','entryDate':'2026-01-01','closureDate':'2026-01-02'}],'equipment':[{'Num_Serie':'RV111111111111','Código_Tipo_modelo':1},{'Num_Serie':'RV111111111111','Código_Tipo_modelo':2}],'models':[{'Código':1,'Tipo_Modelo':'A'},{'Código':2,'Tipo_Modelo':'B'}]})
  self.assertEqual(d['rows'][0]['equipment'],'');self.assertFalse(d['rows'][0]['serialUsable']);self.assertIsNone(d['rows'][0]['nextEntryDate'])
 def test_money(self):
  self.assertEqual(cents('0'),0);self.assertIsNone(cents(None));self.assertIsNone(cents('NaN'));self.assertIsNone(cents('10000000000000'))
if __name__=='__main__':unittest.main()
