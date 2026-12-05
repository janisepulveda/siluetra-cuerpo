# servidor local para siluetra, sin caché: el navegador siempre carga la última versión.
#   python3 servir.py          (puerto 8001)
#   python3 servir.py 8000     (otro puerto)
import http.server
import os
import sys

class SinCache(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

os.chdir(os.path.dirname(os.path.abspath(__file__)))
puerto = int(sys.argv[1]) if len(sys.argv) > 1 else 8001
print(f"siluetra en http://localhost:{puerto}")
http.server.ThreadingHTTPServer(("127.0.0.1", puerto), SinCache).serve_forever()
