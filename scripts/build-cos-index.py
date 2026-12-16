from pathlib import Path
import runpy, json, struct, gzip, hashlib
features=runpy.run_path("scripts/build-shared-gallery.py")["features"]
root=Path("cos-snapshot")
assets=json.loads((root/"manifest.json").read_bytes())["assets"]
out=Path("cos-index")
out.mkdir(exist_ok=True)
shards=[]
for n in range(0,len(assets),400):
    batch=assets[n:n+400]
    buf=bytearray(b"TJI1"+struct.pack("<I",len(batch)))
    for a in batch:
        key=("cos:"+a["id"]).encode()
        w,h,k,v,*arrays=features((root/a["preview"]).read_bytes())
        buf.extend(struct.pack("<H",len(key))+key+struct.pack("<HHHf",w,h,k,v)+b"".join(arrays))
    data=gzip.compress(buf,mtime=0)
    name=hashlib.sha256(data).hexdigest()[:20]+".bin"
    (out/name).write_bytes(data)
    shards.append(name)
    print(name,len(data))
(out/"index.json").write_text(json.dumps(dict(shards=shards,count=len(assets))))
