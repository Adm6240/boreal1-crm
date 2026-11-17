"""Historical local copy -> authenticated snapshot -> Workstation dashboard."""
import argparse,datetime as dt,hashlib,json,os,pathlib,subprocess,sys,time
from production import enrich
from integrator import BASE,lock,load,sync,transport,validate
SOURCE=pathlib.Path(r'C:\TesteBoreal\SistManut2015-2007.accdb')
STATE=pathlib.Path(r'C:\TesteBoreal\IntegradorEstado')
def upload(data,state,send):
    rows=validate(data['rows'])
    fingerprint=hashlib.sha256(json.dumps(rows,sort_keys=True,ensure_ascii=False,separators=(',',':')).encode()).hexdigest()
    old=load(state) if pathlib.Path(state).exists() else {}
    # Keep pending run ID/time on retransmission; capture time alone must not
    # turn lost commit acknowledgements into duplicate generations.
    captured=old['capturedAt'] if old.get('fingerprint')==fingerprint else data['capturedAt']
    def service_send(b):
        if b['action']=='begin':b={**b,'contract':'maintenance-services-v4','month':'all','sourceMode':'local-test'}
        result=send(b)
        if b['action']=='rows':print('Lote de',len(b['rows']),'servicos recebido.',flush=True)
        return result
    return sync(rows,captured,state,service_send)
def report_reader_failure(result):
    print('Falha de leitura; painel anterior preservado. Detalhes do leitor:',flush=True)
    detail=(result.stdout or '').strip()
    if detail: print(detail[-3500:],flush=True)
    else: print('Consulte a mensagem do PowerShell acima.',flush=True)
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--once',action='store_true');parser.add_argument('--dry-run',action='store_true');a=parser.parse_args()
    if sys.platform!='win32':raise SystemExit('Este teste precisa ser executado no Windows do usuario.')
    STATE.mkdir(parents=True,exist_ok=True)
    endpoint='https://boreal-workstation.danielle-faria141475.chatgpt.site/api/integrations/access/ingest'
    exe=pathlib.Path(os.environ.get('WINDIR',r'C:\Windows'))/'SysWOW64/WindowsPowerShell/v1.0/powershell.exe'
    if not exe.exists():raise SystemExit('PowerShell de 32 bits nao encontrado.')
    send=None if a.dry_run else transport({'endpoint':endpoint})
    print('TESTE LOCAL V5.1 - Historico de entradas, categorias, servicos e valores. Origem:',SOURCE,flush=True)
    print('Salve e feche o Access apos cada alteracao. Ctrl+C para parar.',flush=True)
    last_signature=None
    with lock(STATE/'local-test.lock'):
        while True:
            try:
                stat=SOURCE.stat();signature=(stat.st_size,stat.st_mtime_ns)
                if signature!=last_signature or a.once or a.dry_run:
                    result=subprocess.run([str(exe),'-NoProfile','-NonInteractive','-File',str(BASE/'Read-Local-Services.ps1')],input=json.dumps({'source':str(SOURCE)}),encoding='utf-8',stdout=subprocess.PIPE,timeout=600)
                    if result.returncode:
                        report_reader_failure(result)
                        if a.once or a.dry_run:raise SystemExit(1)
                    else:
                        print('Cruzando modelos, pecas e historico por serial...',flush=True)
                        data=enrich(json.loads(result.stdout.lstrip('\ufeff')));validate(data['rows'])
                        print('OS no historico:',data['sourceOS'],'Registros (entradas + servicos):',len(data['rows']),'Sem responsavel:',data['excludedMissingAuthor'],flush=True)
                        outcome={'dryRun':True} if a.dry_run else upload(data,STATE/'production-checkpoint.json',send)
                        print('Resultado:',json.dumps(outcome),flush=True);last_signature=signature
                else:print('Copia local sem mudanca. Aguardando...',flush=True)
            except KeyboardInterrupt:return
            except Exception as error:
                # HTTP errors don't log bearer token or request body.
                print('Ciclo nao confirmado:',type(error).__name__,str(error)[:180],flush=True)
                if a.once or a.dry_run:raise SystemExit(1)
            if a.once or a.dry_run:return
            time.sleep(60)
if __name__=='__main__':main()
