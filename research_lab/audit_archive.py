"""Read-only aggregate integrity audit. No array payload interpretation, model inference or geolocation."""
import argparse, collections, datetime, hashlib, json, math
from pathlib import Path
from numpy.lib import format as nf

def audit(folder):
    files=sorted(f for f in folder.iterdir() if f.is_file() and not f.is_symlink())
    arrays=[f for f in files if f.suffix.lower()==".npy"]
    types=collections.Counter(); hashes=collections.Counter()
    readable=0; size_ok=0; failures=0; hashed=0
    for f in arrays:
        try:
            with f.open("rb") as stream:
                version=nf.read_magic(stream)
                if version==(1,0): shape,_,dtype=nf.read_array_header_1_0(stream)
                elif version==(2,0): shape,_,dtype=nf.read_array_header_2_0(stream)
                else: raise ValueError("Unsupported NPY header version")
                if dtype.hasobject: raise ValueError("Object arrays not supported")
                readable+=1
                types[(len(shape),str(dtype))]+=1
                if stream.tell()+math.prod(shape)*dtype.itemsize==f.stat().st_size: size_ok+=1
                stream.seek(0)
                digest=hashlib.sha256()
                for chunk in iter(lambda:stream.read(1024*1024),b""): digest.update(chunk)
                hashes[digest.hexdigest()]+=1; hashed+=1
        except (OSError,ValueError,EOFError,OverflowError): failures+=1
    return {"schema":1,"archive":folder.name,"auditedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),
      "files":len(files),"arrays":len(arrays),"bytes":sum(f.stat().st_size for f in arrays),
      "readableHeaders":readable,"sizeConsistent":size_ok,"hashed":hashed,"errors":failures,
      "duplicateFiles":sum(n-1 for n in hashes.values()),"duplicateGroups":sum(n>1 for n in hashes.values()),
      "types":[{"rank":rank,"dtype":dtype,"count":n} for (rank,dtype),n in sorted(types.items())],
      "documentationFiles":sum(f.suffix.lower() in {".md",".txt",".pdf",".csv",".json",".xml",".yaml",".yml"} for f in files),
      "labelStatus":"Not verified","provenanceStatus":"Not verified","benchmarkStatus":"No linked independently verified evaluation",
      "scope":"Top-level regular files only; header, payload length and exact-byte hashing. No interpretation of array contents."}

if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("folder",type=Path);parser.add_argument("output",type=Path)
    args=parser.parse_args()
    result=audit(args.folder)
    args.output.write_text(json.dumps(result,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(result))
