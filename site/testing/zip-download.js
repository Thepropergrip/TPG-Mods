// Small, uncompressed ZIPs for explicitly selected kneeboard pages. No third-party code.
const table = Array.from({ length: 256 }, (_, n) => { for (let i=0;i<8;i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function crc32(bytes) { let crc=0xffffffff; for (const byte of bytes) crc=table[(crc ^ byte)&255] ^ (crc >>> 8); return (crc ^ 0xffffffff) >>> 0; }
export async function selectedZip(files) {
  const chunks=[], directory=[], encoder=new TextEncoder(); let offset=0, centralSize=0;
  for (const file of files) {
    const name=encoder.encode(file.name), bytes=new Uint8Array(await file.blob.arrayBuffer()), crc=crc32(bytes);
    const local=new Uint8Array(30), view=new DataView(local.buffer);
    view.setUint32(0,0x04034b50,true);view.setUint16(4,20,true);view.setUint16(6,0x800,true);view.setUint32(14,crc,true);view.setUint32(18,bytes.length,true);view.setUint32(22,bytes.length,true);view.setUint16(26,name.length,true);
    const central=new Uint8Array(46), cv=new DataView(central.buffer);
    cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint32(16,crc,true);cv.setUint32(20,bytes.length,true);cv.setUint32(24,bytes.length,true);cv.setUint16(28,name.length,true);cv.setUint32(42,offset,true);
    chunks.push(local,name,bytes);directory.push(central,name);offset+=local.length+name.length+bytes.length;centralSize+=central.length+name.length;
  }
  const end=new Uint8Array(22), ev=new DataView(end.buffer);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,files.length,true);ev.setUint16(10,files.length,true);ev.setUint32(12,centralSize,true);ev.setUint32(16,offset,true);
  return new Blob([...chunks,...directory,end],{type:'application/zip'});
}
export function browserDownload(blob, filename) {
  const url=URL.createObjectURL(blob), link=document.createElement('a');link.href=url;link.download=filename;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
