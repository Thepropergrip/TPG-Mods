"""Build a range-addressable manifest from an existing, verified release ZIP."""
import argparse, hashlib, json, re, struct, zipfile
from pathlib import Path

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('archive',type=Path)
parser.add_argument('destination',type=Path)
parser.add_argument('--variant',default='Standard')
parser.add_argument('--kneeboard-zip',type=Path,required=True,help='Matching current kneeboard ZIP; its offsets are separate from the full mod ZIP')
args=parser.parse_args()
archive,destination=args.archive,args.destination
files=[]
with zipfile.ZipFile(archive) as z, archive.open('rb') as raw:
    version_match=re.search(r"\bversion\s*=\s*['\"]([^'\"]+)['\"]",z.read('TPG_Raider_Drone/entry.lua').decode('utf-8-sig'))
    if not version_match: raise ValueError('No version found in release entry.lua')
    for entry in z.infolist():
        if entry.is_dir(): continue
        parts=entry.filename.split('/')
        assert parts[0]=='TPG_Raider_Drone' and all(p not in ('','..','.') for p in parts)
        if parts[1].lower() in ('_tpgupdater','lidararchive'):
            raise ValueError('Release contains local updater state or personal LiDAR captures: '+entry.filename)
        assert entry.compress_type in (0,8) and not (entry.flag_bits & 1)
        digest=hashlib.sha256()
        with z.open(entry) as stream:
            while chunk:=stream.read(1024*1024): digest.update(chunk)
        raw.seek(entry.header_offset)
        header=raw.read(30)
        assert header[:4]==b'PK\x03\x04'
        name_length,extra_length=struct.unpack_from('<HH',header,26)
        files.append(dict(path='/'.join(parts[1:]),size=entry.file_size,sha256=digest.hexdigest(),offset=entry.header_offset+30+name_length+extra_length,compressedSize=entry.compress_size,method=entry.compress_type))
payload=dict(format=1,version=version_match.group(1),variant=args.variant,root='TPG_Raider_Drone',archiveSize=archive.stat().st_size,files=files,obsolete=[])
pages=[]
with zipfile.ZipFile(args.kneeboard_zip) as kb,args.kneeboard_zip.open('rb') as raw:
    for entry in kb.infolist():
        if entry.is_dir(): continue
        name=Path(entry.filename).name
        if entry.filename not in (name,'KNEEBOARD/'+name) or entry.compress_type not in (0,8) or entry.flag_bits&1: raise ValueError('Unexpected kneeboard ZIP entry')
        digest=hashlib.sha256(kb.read(entry)).hexdigest()
        original=next((f for f in files if f['path'].lower()=='kneeboard/'+name.lower()),None)
        if not original or original['sha256']!=digest: raise ValueError('Kneeboard ZIP does not match this full release')
        raw.seek(entry.header_offset);header=raw.read(30);name_length,extra_length=struct.unpack_from('<HH',header,26)
        pages.append(dict(path=name,size=entry.file_size,sha256=digest,offset=entry.header_offset+30+name_length+extra_length,compressedSize=entry.compress_size,method=entry.compress_type))
if not pages: raise ValueError('Kneeboard ZIP has no pages')
payload['kneeboard']=dict(archiveSize=args.kneeboard_zip.stat().st_size,files=pages,profileFolders=['TPG_AKINCI_C','TPG_Raider_Drone'])
destination.parent.mkdir(parents=True,exist_ok=True)
destination.write_text(json.dumps(payload,separators=(',',':')),encoding='utf-8')
print(f'Prepared {len(files)} verified file entries; latest archive is {archive.stat().st_size} bytes.')
