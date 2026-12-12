"""Bounded synthetic classroom/environmental image fixture, not real-world accuracy evidence."""
import base64, io, json, time, unittest, urllib.request, urllib.error
from PIL import Image, ImageDraw
URL="http://127.0.0.1:4176"
def fixture(label, i):
    image=Image.new("RGB",(48,48),(40,120,70) if label=="leaves" else (230,180,35))
    draw=ImageDraw.Draw(image)
    draw.rectangle((i+1,i+2,15+i,19+i), fill=(20,70,30) if label=="leaves" else (170,70,10))
    buf=io.BytesIO();image.save(buf,format="PNG")
    return {"label":label,"image":base64.b64encode(buf.getvalue()).decode()}
def call(path,body=None,origin=URL):
    req=urllib.request.Request(URL+path,data=json.dumps(body).encode() if body is not None else None,
        headers={"Origin":origin,"Content-Type":"application/json"})
    with urllib.request.urlopen(req,timeout=10) as r:return json.load(r)
def wait(job):
    for _ in range(120):
        result=call("/api/research/jobs/"+job)
        if result["state"] not in {"validating","training"}:return result
        time.sleep(.25)
    raise RuntimeError("Timed out")
class TestService(unittest.TestCase):
    def test_training(self):
        train=[fixture(c,i) for c in ("leaves","fruit") for i in range(8)]
        test=[fixture(c,i) for c in ("leaves","fruit") for i in range(8,11)]
        result=wait(call("/api/research/train",{"train":train,"test":test,"epochs":5})["id"])
        self.assertEqual(result["state"],"completed",result["message"])
        self.assertEqual(len(result["loss"]),5)
        self.assertEqual(result["metrics"]["count"],6)
        self.assertEqual(sum(map(sum,result["metrics"]["matrix"])),6)
        print("CNN fixture loss:",result["loss"],"metrics:",result["metrics"],flush=True)
    def test_duplicates(self):
        row=fixture("fruit",0)
        result=wait(call("/api/research/train",{"train":[row,row],"test":[fixture("fruit",1)],"epochs":1})["id"])
        self.assertEqual(result["state"],"failed")
        self.assertIn("duplicate",result["message"].lower())
    def test_cross_origin(self):
        with self.assertRaises(urllib.error.HTTPError) as ctx:
            call("/api/research/train",{},origin="http://example.invalid")
        self.assertEqual(ctx.exception.code,403)
if __name__=="__main__": unittest.main(verbosity=2)
