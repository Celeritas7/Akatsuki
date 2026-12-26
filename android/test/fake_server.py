"""Stands in for Akatsuki in the emulator test. Writes one line per request; answers with the code in the file `code`."""
import base64, http.server, json, pathlib, sys

folder = pathlib.Path(sys.argv[1])

class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        code = int((folder / "code").read_text())
        token = base64.b64decode(self.headers["authorization"].split()[1]).decode().split(":", 1)[1]
        with open(folder / "requests", "a") as f:
            f.write(json.dumps({"code": code, "token": token, "path": self.path, **body}) + "\n")
        self.send_response(code)
        self.send_header("content-length", "2")
        self.end_headers()
        self.wfile.write(b"[]")
    def log_message(self, *a): pass

http.server.ThreadingHTTPServer(("127.0.0.1", 8099), H).serve_forever()
