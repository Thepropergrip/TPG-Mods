"""Build a range-addressable manifest from an existing, verified release ZIP."""
import hashlib, json, struct, sys, zipfile
from pathlib import Path

archive, destination = map(Path, sys.argv[1:3])
files=[]
with zipfile.ZipFile(archive) as z, archive.open('rb') as raw:
    for entry in z.infolist():
        if entry.is_dir(): continue
        parts=entry.filename.split('/')
        assert parts[0]=='TPG_Raider_Drone' and all(p not in ('','..','.') for p in parts)
        assert entry.compress_type in (0,8) and not (entry.flag_bits & 1)
        digest=hashlib.sha256()
        with z.open(entry) as stream:
            while chunk:=stream.read(1024*1024): digest.update(chunk)
        raw.seek(entry.header_offset)
        header=raw.read(30)
        assert header[:4]==b'PK\x03\x04'
        name_length,extra_length=struct.unpack_from('<HH',header,26)
        files.append(dict(path='/'.join(parts[1:]),size=entry.file_size,sha256=digest.hexdigest(),offset=entry.header_offset+30+name_length+extra_length,compressedSize=entry.compress_size,method=entry.compress_type))
payload=dict(format=1,version='0.49.16',root='TPG_Raider_Drone',archiveSize=archive.stat().st_size,files=files,obsolete=[])
destination.parent.mkdir(parents=True,exist_ok=True)
destination.write_text(json.dumps(payload,separators=(',',':')),encoding='utf-8')
print(f'Prepared {len(files)} verified file entries; latest archive is {archive.stat().st_size} bytes.')
