from pathlib import Path
import tempfile,threading,subprocess,os,time,json
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
class Handler(BaseHTTPRequestHandler):
 def do_GET(self):
  elapsed=time.monotonic()-started
  if elapsed < 4: time.sleep(3)
  val={'visible':elapsed<8,'track':{'title':'Essai 2' if elapsed>4 else 'Essai','artist':'Artiste'}}
  data=json.dumps(val).encode()
  self.send_response(200);self.send_header('Content-Length',str(len(data)));self.end_headers()
  try:self.wfile.write(data)
  except OSError:pass
 def log_message(self,*_):pass
with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(('127.0.0.1',43821),Handler) as server:
 base=Path(tmp);(base/'Rikai/music').mkdir(parents=True)
 (base/'Rikai/music/widget.json').write_text(json.dumps({'source':'a'*40}))
 started=time.monotonic();threading.Thread(target=server.serve_forever,daemon=True).start()
 r=subprocess.run([os.environ['COMSPEC'],'/d','/c','scripts\\diagnostic-obs.cmd'],env={**os.environ,'LOCALAPPDATA':tmp,'TEMP':tmp},input=b'\r\n',stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=40)
 print(r.stdout.decode('utf-8','replace').encode('ascii','backslashreplace'),flush=True)
 f=next(base.glob('Rikai-OBS-*.txt')).read_text(encoding='utf-8-sig')
 for token in ['Premier','placeholder']: pass
 assert 'Aucune réponse' in f and 'Visible' in f and 'Masqué' in f and 'Terminé' in f,f
 assert 'a'*40 not in f
 print('Windows CMD: timeout, visible/hidden and persisted transcript verified.')
