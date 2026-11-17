"""Boreal Integrador 1.0 -- Python 3.11+, standard library only.
Never opens the production database. Reads a certified backup as bytes, and
runs ACE on an isolated disposable local copy. No SQL supplied by users.
"""
import argparse, datetime as dt, hashlib, json, logging, os, pathlib, shutil
import subprocess, sys, tempfile, time, urllib.request, uuid, contextlib
BASE = pathlib.Path(__file__).resolve().parent
MAX_ROWS = 1_000_000
FIELDS = {'id','number','technician','status','openedAt','startedAt','completedAt','equipment','serial','serviceType','quantity','amountCents','category','entryDate','budgetDate','closureDate','releaseDate','dispatchDate','deliveryDate','defect','soldDate','warrantyMonths','partsValueCents','partsLines','unclassifiedParts','misuse','serialUsable','nextEntryDate'}
def utc(value):
    d = dt.datetime.fromisoformat(value.replace('Z', '+00:00'))
    if d.tzinfo is None: raise ValueError('Data da cópia precisa conter fuso horário.')
    return d.astimezone(dt.timezone.utc)
def sha(path):
    with open(path, 'rb') as f: return hashlib.file_digest(f, 'sha256').hexdigest()
def load(path):
    return json.loads(pathlib.Path(path).read_text(encoding='utf-8-sig'))
def atomic(path, data):
    path = pathlib.Path(path); path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.tmp'); tmp.write_text(json.dumps(data, ensure_ascii=False),encoding='utf-8'); os.replace(tmp, path)
def config(path):
    c = load(path)
    if c.get('enabled') is not True: raise ValueError('Integração desativada na configuração.')
    if not isinstance(c.get('fields'), dict) or not {'id','technician','status'} <= c['fields'].keys() or not c['fields'].keys() <= FIELDS: raise ValueError('Configure os campos id, technician e status.')
    if not 60 <= c.get('intervalSeconds',60) <= 86400: raise ValueError('Intervalo mínimo: 60 segundos.')
    if not 1 <= c.get('maxSnapshotAgeMinutes',120) <= 1440: raise ValueError('Validade máxima da cópia inválida.')
    return c
def certified_copy(c, work):
    root = pathlib.Path(c['backupDirectory']).resolve()
    m = load(root / 'ready.json')
    if m.get('consistentBackup') is not True: raise ValueError('Backup não certificado como consistente.')
    name = m.get('file','')
    if not name or pathlib.PureWindowsPath(name).name != name or pathlib.Path(name).name != name or not name.lower().endswith('.accdb'): raise ValueError('Nome da cópia inválido.')
    captured = utc(m['capturedAt']); now = dt.datetime.now(dt.timezone.utc)
    if captured > now+dt.timedelta(minutes=5) or now-captured > dt.timedelta(minutes=c.get('maxSnapshotAgeMinutes',120)): raise ValueError('Cópia vencida ou data futura.')
    source = root/name
    if source.is_symlink() or source.resolve().parent != root: raise ValueError('Atalhos de banco não são aceitos.')
    # Bytes only: ACE never receives this path, and production path is absent.
    target = pathlib.Path(work)/'snapshot.accdb'; shutil.copyfile(source,target)
    if len(m.get('sha256','')) != 64 or sha(target) != m['sha256'].lower(): raise ValueError('Cópia incompleta ou hash inválido.')
    return target, captured.isoformat(timespec='milliseconds').replace('+00:00','Z')
def extract(c, snapshot, inspect=False):
    if sys.platform != 'win32': raise RuntimeError('Leitura ACE requer Windows PowerShell e provedor Access compatível.')
    exe = pathlib.Path(c.get('powershellExe',r'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'))
    command = [str(exe),'-NoProfile','-NonInteractive','-File',str(BASE/'Read-Access.ps1')]
    raw = json.dumps({'path':str(snapshot),'table':c.get('table'),'fields':c['fields'],'provider':c.get('provider','Microsoft.ACE.OLEDB.12.0'),'timeZone':c.get('timeZone','E. South America Standard Time'),'inspect':inspect})
    r = subprocess.run(command,input=raw,encoding='utf-8',capture_output=True,timeout=300)
    if r.returncode: raise RuntimeError('Falha de leitura ACE. Confira provedor, arquitetura, tabela e permissões na cópia; execute o diagnóstico local.')
    return json.loads(r.stdout.lstrip('\ufeff'))
def validate(rows):
    if not isinstance(rows,list) or not 1 <= len(rows) <= MAX_ROWS: raise ValueError('Snapshot vazio ou acima de 1.000.000 linhas; painel anterior preservado.')
    ids=set()
    for row in rows:
        if not isinstance(row,dict) or not row.keys() <= FIELDS: raise ValueError('Campos inválidos.')
        if not row.get('id') or not row.get('technician') or not row.get('status'): raise ValueError('ID, técnico ou situação ausente.')
        if row['id'] in ids: raise ValueError('ID duplicado; use uma tabela com uma linha por O.S.')
        ids.add(row['id'])
    return rows
def transport(c):
    endpoint=c['endpoint']
    from urllib.parse import urlsplit
    u=urlsplit(endpoint)
    if u.scheme!='https' or u.hostname!='boreal-workstation.danielle-faria141475.chatgpt.site' or u.path!='/api/integrations/access/ingest' or u.query or u.fragment or u.username or u.password or u.port not in (None,443): raise ValueError('Destino não autorizado.')
    # No redirects: never forward the bearer credential to another host.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args,**kwargs): return None
    opener=urllib.request.build_opener(NoRedirect())
    token=os.environ.get('BOREAL_INTEGRATOR_TOKEN','')
    if len(token)!=67 or not token.startswith('bi_'): raise ValueError('Defina BOREAL_INTEGRATOR_TOKEN na conta executora.')
    def send(payload):
        req=urllib.request.Request(endpoint,json.dumps(payload,ensure_ascii=False).encode('utf-8'),{'Authorization':'Bearer '+token,'Content-Type':'application/json','User-Agent':'Boreal-Access-Integrator/2.0','Accept':'application/json'},method='POST')
        with opener.open(req,timeout=60) as response:
            result=json.load(response)
            if result.get('ok') is not True: raise RuntimeError('Recebimento não confirmado.')
            return result
    return send
def sync(rows, captured, statepath, send):
    validate(rows)
    fingerprint=hashlib.sha256(json.dumps(rows,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
    state=load(statepath) if pathlib.Path(statepath).exists() else {}
    if state.get('capturedAt')==captured and state.get('fingerprint')==fingerprint and state.get('committed'): return {'skipped':True,'count':len(rows)}
    if state.get('capturedAt')!=captured or state.get('fingerprint')!=fingerprint: state={'runId':str(uuid.uuid4()),'capturedAt':captured,'fingerprint':fingerprint,'committed':False}
    atomic(statepath,state) # Run ID survives a lost response and restarts.
    begun=send({'action':'begin','runId':state['runId'],'capturedAt':captured,'fingerprint':fingerprint,'count':len(rows)})
    if begun.get('committed'):
        state['committed']=True;atomic(statepath,state);return begun
    for start in range(0,len(rows),100): send({'action':'rows','runId':state['runId'],'rows':rows[start:start+100]})
    result=send({'action':'commit','runId':state['runId']})
    state['committed']=True;atomic(statepath,state)
    return result
@contextlib.contextmanager
def lock(path):
    path=pathlib.Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    with open(path,'a+b') as f:
        if sys.platform=='win32':
            import msvcrt
            if f.tell()==0:f.write(b'0');f.flush()
            f.seek(0);msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
        try:yield
        finally:
            if sys.platform=='win32':f.seek(0);msvcrt.locking(f.fileno(),msvcrt.LK_UNLCK,1)
            else:fcntl.flock(f,fcntl.LOCK_UN)
def main():
    p=argparse.ArgumentParser();p.add_argument('--config',default=str(BASE/'config.json'));p.add_argument('--once',action='store_true');p.add_argument('--dry-run',action='store_true');p.add_argument('--inspect',action='store_true');args=p.parse_args()
    c=config(args.config);state=pathlib.Path(c.get('stateDirectory',str(BASE/'state')));state.mkdir(parents=True,exist_ok=True)
    from logging.handlers import RotatingFileHandler
    logging.basicConfig(level=logging.INFO,handlers=[RotatingFileHandler(state/'integrator.log',maxBytes=1_000_000,backupCount=3,encoding='utf-8'),logging.StreamHandler()],format='%(asctime)s %(levelname)s %(message)s')
    with lock(state/'runner.lock'):
        while True:
            try:
                with tempfile.TemporaryDirectory(prefix='boreal-access-') as work:
                    snapshot,captured=certified_copy(c,work);before=sha(snapshot);data=extract(c,snapshot,args.inspect)
                    if sha(snapshot)!=before:raise RuntimeError('A cópia de trabalho mudou durante a leitura. Envio cancelado.')
                if args.inspect:print(json.dumps(data,ensure_ascii=False,indent=2));return
                rows=validate(data)
                result={'dryRun':True,'count':len(rows)} if args.dry_run else sync(rows,captured,state/'checkpoint.json',transport(c))
                logging.info('Sincronização: %s',json.dumps(result))
            except Exception as e:
                # No credentials, paths, payloads or database content in normal logs.
                logging.error('Ciclo falhou: %s',type(e).__name__)
                if args.once or args.dry_run or args.inspect:raise SystemExit('Falha. Confira configuração, cópia consistente e diagnóstico local.')
            if args.once or args.dry_run:return
            time.sleep(c.get('intervalSeconds',60))
if __name__=='__main__':main()
