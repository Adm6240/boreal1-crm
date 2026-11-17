import unittest, tempfile, pathlib, sys, hashlib, json, datetime as dt
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import integrator as m
import local_test as local
class Tests(unittest.TestCase):
 def test_retry_same_id_and_lost_commit_ack(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d)/'state.json';calls=[];committed=False
   def send(b):
    nonlocal committed
    calls.append(b)
    if b['action']=='commit':committed=True;raise OSError('response lost')
    return {'ok':True,'committed':committed}
   rows=[{'id':'1','technician':'Fernando','status':'feito'}]
   with self.assertRaises(OSError):m.sync(rows,'2026-11-13T12:00:00.000Z',p,send)
   first=m.load(p)['runId'];r=m.sync(rows,'2026-11-13T12:00:00.000Z',p,send)
   self.assertTrue(r['committed']);self.assertEqual(first,m.load(p)['runId']);self.assertTrue(m.load(p)['committed'])
 def test_chunks_and_skip(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d)/'state.json';calls=[]
   def send(b):calls.append(b);return {'ok':True}
   rows=[{'id':str(n),'technician':'T','status':'S'} for n in range(205)]
   m.sync(rows,'2026-11-13T12:00:00.000Z',p,send)
   self.assertEqual([len(b['rows']) for b in calls if 'rows'in b],[100,100,5]);self.assertTrue(m.sync(rows,'2026-11-13T12:00:00.000Z',p,send)['skipped'])
 def test_duplicate_empty(self):
  for rows in [[],[{'id':'1','technician':'T','status':'S'}]*2]:
   with self.assertRaises(ValueError):m.validate(rows)
 def test_copy_integrity_age_and_traversal(self):
  with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as w:
   root=pathlib.Path(d);source=root/'backup.accdb';source.write_bytes(b'offline fixture');h=m.sha(source)
   manifest={'file':'backup.accdb','capturedAt':dt.datetime.now(dt.timezone.utc).isoformat(),'consistentBackup':True,'sha256':h};m.atomic(root/'ready.json',manifest)
   c={'backupDirectory':d,'maxSnapshotAgeMinutes':120}
   copy,captured=m.certified_copy(c,w);self.assertEqual(m.sha(copy),h);self.assertEqual(m.sha(source),h)
   for bad in [{'sha256':'0'*64},{'file':'../production.accdb'},{'consistentBackup':False},{'capturedAt':'2000-01-01T00:00:00Z'}]:
    m.atomic(root/'ready.json',{**manifest,**bad})
    with self.assertRaises((ValueError,FileNotFoundError)):m.certified_copy(c,w)
 def test_config_disabled_and_destination(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d)/'config.json';m.atomic(p,{'enabled':False})
   with self.assertRaises(ValueError):m.config(p)
  for endpoint in ['http://boreal.test','https://evil.test/api/integrations/access/ingest','https://boreal-workstation.danielle-faria141475.chatgpt.site/api/integrations/access/ingest?token=x']:
   with self.assertRaises(ValueError):m.transport({'endpoint':endpoint})
 def test_lock(self):
  with tempfile.TemporaryDirectory() as d:
   p=pathlib.Path(d)/'lock'
   with m.lock(p):
    with self.assertRaises((OSError,BlockingIOError)):
     with m.lock(p):pass

 def test_failed_reader_displays_captured_powershell_error(self):
  from io import StringIO
  from contextlib import redirect_stdout
  from types import SimpleNamespace
  output=StringIO()
  with redirect_stdout(output):local.report_reader_failure(SimpleNamespace(stdout='Falha na invocacao: System.Decimal nao possui Abs.'))
  self.assertIn('System.Decimal nao possui Abs',output.getvalue())
  self.assertIn('painel anterior preservado',output.getvalue())
  output=StringIO()
  with redirect_stdout(output):local.report_reader_failure(SimpleNamespace(stdout=''))
  self.assertIn('PowerShell acima',output.getvalue())

 def test_local_upload_contract_and_unchanged_capture(self):
  with tempfile.TemporaryDirectory() as d:
   path=pathlib.Path(d)/'local.json';calls=[]
   def send(b):calls.append(b);return {'ok':True}
   data={'rows':[{'id':'1:budget','number':'1','technician':'T','status':'S','serviceType':'budget','completedAt':'2026-11-03T13:00:00.000Z'}],'capturedAt':'2026-11-14T12:00:00.000Z'}
   local.upload(data,path,send)
   self.assertEqual(calls[0]['contract'],'maintenance-services-v4')
   self.assertEqual(calls[0]['month'],'all')
   self.assertEqual(calls[0]['sourceMode'],'local-test')
   count=len(calls);data['capturedAt']='2026-11-14T12:01:00.000Z'
   self.assertTrue(local.upload(data,path,send)['skipped']);self.assertEqual(count,len(calls))

if __name__=='__main__':unittest.main()
