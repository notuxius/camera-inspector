import hashlib
import os
import shutil
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path


def check_download(directory, responses, expected_success):
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            status, body = responses[min(len(requests), len(responses) - 1)]
            requests.append(self.path)
            self.send_response(status)
            self.end_headers()
            self.wfile.write(body)

    output = directory / "verified archive"
    digest = hashlib.sha256(b"valid").hexdigest()
    script = Path(__file__).resolve().parents[1] / "scripts/download-verified.sh"
    with HTTPServer(("127.0.0.1", 0), Handler) as server:
        thread = threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            result = subprocess.run(
                [shutil.which("bash"), str(script), f"http://127.0.0.1:{server.server_port}/asset", digest, output.name],
                cwd=directory,
                env={**os.environ, "BASH_ENV": "skip-delay.sh"},
                timeout=15,
            )
        finally:
            server.shutdown()
            thread.join()

    assert len(requests) == len(responses)
    assert len(set(requests)) == len(requests), requests
    assert (result.returncode == 0) == expected_success
    assert not output.with_suffix(".part").exists()
    if expected_success:
        assert output.read_bytes() == b"valid"
        output.unlink()
    else:
        assert not output.exists()


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        directory = Path(temp)
        (directory / "skip-delay.sh").write_bytes(b"sleep() { :; }\n")
        check_download(directory, [(200, b"valid")], True)
        check_download(directory, [(618, b""), (200, b"corrupt"), (200, b"valid")], True)
        check_download(directory, [(200, b"corrupt")] * 3, False)
