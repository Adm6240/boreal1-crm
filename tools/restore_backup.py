"""Validate Boreal backup volumes and restore only into a NEW local directory."""
import argparse, base64, hashlib, json, math, pathlib, re, sqlite3, tempfile

def identifier(name):
    return '"' + name.replace('"', '""') + '"'

def value(typed):
    kind, data = typed
    if kind == 'null': return None
    if kind == 'integer': return int(data)
    if kind == 'real': return float(data)
    if kind == 'blob': return bytes.fromhex(data)
    if kind == 'text': return data
    raise ValueError('Unknown SQLite value type')

def restore(volumes, destination):
    destination = pathlib.Path(destination).resolve()
    if destination.exists(): raise ValueError('Choose a new, nonexistent destination directory')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='boreal-restore-', dir=destination.parent) as temporary:
        stage = pathlib.Path(temporary)
        manifest, expected, received, numbers = None, {}, set(), set()
        db = sqlite3.connect(stage/'boreal.sqlite')
        db.execute('PRAGMA foreign_keys=OFF')
        db.execute('BEGIN')
        row_count, file_parts, file_sizes = 0, {}, {}
        for filename in volumes:
            with open(filename, encoding='utf-8') as source:
                for line in source:
                    record = json.loads(line)
                    if record['type'] == 'manifest':
                        current = record['data']
                        if current.get('format') != 'boreal-backup-v1': raise ValueError('Unknown backup format')
                        if manifest is None:
                            manifest = current
                            expected = {p['part_key']:p for p in manifest['parts']}
                            for obj in manifest['schema']:
                                if obj['type']=='table':
                                    if not re.match(r'^CREATE\s+TABLE\b', obj['sql'], re.I): raise ValueError('Unsupported table definition')
                                    db.execute(obj['sql'])
                        elif current != manifest: raise ValueError('Do not mix volumes from different backups')
                        if record['volume'] in numbers: raise ValueError('Duplicate backup volume')
                        numbers.add(record['volume'])
                    elif record['type'] == 'part':
                        k = record['key']
                        if manifest is None or k not in expected or k in received: raise ValueError('Unexpected or duplicate backup part')
                        meta = expected[k]
                        raw = base64.b64decode(record['data'], validate=True)
                        if len(raw)!=meta['size'] or hashlib.sha256(raw).hexdigest()!=meta['sha256']: raise ValueError('Backup checksum mismatch')
                        received.add(k)
                        if meta['kind']=='database':
                            for row in json.loads(raw):
                                if row['table'] not in {o['name'] for o in manifest['schema'] if o['type']=='table'}: raise ValueError('Unknown table')
                                fields=list(row['data'])
                                sql='INSERT INTO '+identifier(row['table'])+' ('+','.join(map(identifier,fields))+') VALUES ('+','.join('?' for _ in fields)+')'
                                db.execute(sql,[value(row['data'][c]) for c in fields]); row_count+=1
                        elif meta['kind']=='file':
                            m=meta['metadata']; key=m['key']; path=pathlib.PurePosixPath(key)
                            if path.is_absolute() or '\\' in key or any(p in ('..','.') for p in path.parts) or re.match(r'^[A-Za-z]:',key): raise ValueError('Unsafe file path')
                            target=(stage/'files'/path).resolve()
                            if not target.is_relative_to(stage/'files'): raise ValueError('Unsafe file path')
                            target.parent.mkdir(parents=True,exist_ok=True)
                            intervals=file_parts.setdefault(key,[])
                            if any(a<m['offset']+len(raw) and m['offset']<b for a,b in intervals): raise ValueError('Overlapping file parts')
                            intervals.append((m['offset'],m['offset']+len(raw)));file_sizes[key]=m['totalSize']
                            with open(target,'r+b' if target.exists() else 'wb') as output:
                                output.seek(m['offset']);output.write(raw)
                        else: raise ValueError('Unknown backup part type')
                    else: raise ValueError('Unknown backup record')
        if manifest is None or set(expected)!=received: raise ValueError('Missing backup parts or volumes')
        if len(numbers)!=manifest['summary']['volumes']: raise ValueError('Missing backup volumes')
        for key,intervals in file_parts.items():
            end=0
            for a,b in sorted(intervals):
                if a!=end: raise ValueError('Missing file range')
                end=b
            if end!=file_sizes[key]: raise ValueError('File length mismatch')
        for obj in manifest['schema']:
            if obj['type']!='table':
                if not re.match(r'^CREATE\s+(?:UNIQUE\s+)?(?:INDEX|VIEW|TRIGGER)\b',obj['sql'],re.I): raise ValueError('Unsupported schema definition')
                db.execute(obj['sql'])
        if db.execute('PRAGMA foreign_key_check').fetchone(): raise ValueError('Broken foreign-key references')
        if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok': raise ValueError('SQLite integrity check failed')
        if row_count!=manifest['summary']['rows'] or len(file_parts)!=manifest['summary']['files']: raise ValueError('Backup record counts do not match')
        db.commit(); db.close()
        (stage/'manifest.json').write_text(json.dumps(manifest,indent=2,ensure_ascii=False),encoding='utf-8')
        pathlib.Path(temporary).rename(destination)
    return {'rows':row_count,'files':len(file_parts),'database':str(destination/'boreal.sqlite'),'integrity':'ok'}

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('volumes', nargs='+', help='Downloaded .ndjson backup volumes')
    parser.add_argument('--output', required=True, help='New local directory; never a production database')
    args=parser.parse_args()
    print(json.dumps(restore(args.volumes,args.output),ensure_ascii=False))
