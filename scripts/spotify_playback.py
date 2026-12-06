"""Run the shipping music worker with its parent pipe held open and synthetic Spotify playback."""
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import queue
import ssl
import subprocess
import sys
import tempfile
import threading
import time
from urllib.request import build_opener, ProxyHandler, Request

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID, ExtendedKeyUsageOID

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai-worker"))
from music_service import protect

local = build_opener(ProxyHandler({}))


@contextmanager
def spotify_fixture(root):
    # Only the test child trusts this ephemeral certificate. The fixture never
    # opens an outbound connection or receives a real account credential.
    hosts = {"accounts.spotify.com", "api.spotify.com", "i.scdn.co"}
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "Rikai playback fixture")])
    now = datetime.now(timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name)
            .public_key(key.public_key()).serial_number(x509.random_serial_number())
            .not_valid_before(now - timedelta(minutes=5)).not_valid_after(now + timedelta(hours=2))
            .add_extension(x509.SubjectAlternativeName([x509.DNSName(h) for h in sorted(hosts)]), False)
            .add_extension(x509.BasicConstraints(ca=True, path_length=None), True)
            .add_extension(x509.KeyUsage(True, False, True, False, False, True, True, None, None), True)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), False)
            .add_extension(x509.SubjectKeyIdentifier.from_public_key(key.public_key()), False)
            .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(key.public_key()), False)
            .sign(key, hashes.SHA256()))
    ca = root / "fixture.pem"
    ca.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    pk = root / "fixture.key"
    pk.write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                     serialization.NoEncryption()))
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(ca, pk)
    player = {"title": "Premier morceau", "playing": True}
    covers = [(ROOT / f"ai-worker/music_assets/cover{i}.jpg").read_bytes() for i in range(2)]

    class Endpoint(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def respond(self, obj, content_type="application/json"):
            data = obj if isinstance(obj, bytes) else json.dumps(obj).encode()
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_POST(self):
            if self.path != "/api/token":
                return self.send_error(404)
            self.rfile.read(int(self.headers["Content-Length"]))
            print("Fixture received token request", flush=True)
            self.respond({"access_token": "fixture-access", "expires_in": 3600})

        def do_GET(self):
            if self.path in ("/image/0", "/image/1"):
                return self.respond(covers[int(self.path[-1])], "image/jpeg")
            if self.path == "/v1/me":
                return self.respond({"display_name": "Camille"})
            if self.path.split("?")[0] != "/v1/me/player/currently-playing":
                return self.send_error(404)
            title = player["title"]
            print("Fixture returned playback", title, flush=True)
            self.respond({"is_playing": player["playing"], "progress_ms": 1000, "item": {
                "id": title, "name": title, "artists": [{"name": player.get("artist", "Artiste test")}],
                "album": {"images": [{"url": ("https://i.scdn.co/image/0" if title == "Premier morceau" else "https://i.scdn.co/image/1"), "width": 300}]}}})

    class FixtureConnection(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_CONNECT(self):
            if self.path not in {h + ":443" for h in hosts}:
                return self.send_error(404)
            self.send_response_only(200)
            self.end_headers()
            with ctx.wrap_socket(self.connection, server_side=True) as peer:
                Endpoint(peer, self.client_address, self.server)
                peer.settimeout(1)
                try:
                    peer.unwrap().close()
                except OSError:
                    pass

    with ThreadingHTTPServer(("127.0.0.1", 0), FixtureConnection) as host:
        threading.Thread(target=host.serve_forever, daemon=True).start()
        proxy = "http://127.0.0.1:" + str(host.server_port)
        try:
            yield player, {"https_proxy": proxy, "http_proxy": proxy, "HTTPS_PROXY": proxy, "HTTP_PROXY": proxy,
                          "no_proxy": "127.0.0.1,localhost", "NO_PROXY": "127.0.0.1,localhost", "REQUESTS_CA_BUNDLE": str(ca)}
        finally:
            host.shutdown()


def seed(folder):
    folder.mkdir(exist_ok=True, parents=True)
    (folder / "spotify-client-id.txt").write_text("1" * 32)
    data = json.dumps({"refresh": "fixture-refresh", "client": "1" * 32}).encode()
    (folder / "spotify-session.bin").write_bytes(protect(data, True))


def await_frame(url, key, predicate, label, timeout=16):
    end = time.monotonic() + timeout
    last = None
    while time.monotonic() < end:
        req = Request(url, headers={"X-Rikai-Editor": key} if key else {})
        try:
            with local.open(req, timeout=1.5) as r:
                last = json.load(r)
        except (OSError, TimeoutError):
            last = None
        if last and predicate(last):
            print(label, flush=True)
            return last
        time.sleep(0.2)
    raise RuntimeError(f"{label} timed out; last status = {last and (last['track']['title'], last.get('message'))!r}")


def run(command):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        root = Path(tmp)
        folder = root / "music"
        seed(folder)
        with spotify_fixture(root) as (player, env):
            child = subprocess.Popen([*command, "--music-service", str(folder)],
                                     env={**os.environ, **env}, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            try:
                lines = queue.Queue()
                threading.Thread(target=lambda: lines.put(child.stdout.readline()), daemon=True).start()
                url = json.loads(lines.get(timeout=35))["editor"]
                child.stdout.close()  # Matches the desktop's one-shot startup pipe.
                base, key = url.split("/edit/")
                editor = base + "/api/state"
                first = await_frame(editor, key, lambda f: f["account"] and f["track"]["title"] == player["title"],
                                    "Initial Spotify track received")
                source = base + first["source"] + "/state"
                await_frame(source, None, lambda f: f["track"]["tint"] != "#67706c" and f["track"]["title"] == player["title"],
                            "Album decoded while parent pipe remains open")
                player["title"] = "Deuxième morceau"
                for endpoint, secret in [(editor, key), (source, None)]:
                    await_frame(endpoint, secret, lambda f: f["track"]["title"] == player["title"] and f["visible"],
                                "Next song visible in " + ("editor" if secret else "OBS source"))
                player["playing"] = False
                await_frame(editor, key, lambda f: f["play"] == "paused", "Editor received pause")
                await_frame(source, None, lambda f: not f["visible"], "OBS source hides after configured delay")
                player.update(title="Reprise", playing=True)
                await_frame(source, None, lambda f: f["track"]["title"] == "Reprise" and f["visible"], "OBS resumes")
                child.stdin.close()
                assert child.wait(timeout=6) == 0, "The service did not exit after its parent disconnected"
            finally:
                child.kill()
                child.wait()


if __name__ == "__main__":
    run(sys.argv[1:])
