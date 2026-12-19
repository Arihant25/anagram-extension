"""Local scoring server for the Anagram extension. Listens on 127.0.0.1 only."""

import argparse
import gc
import json
import os
import threading
import time
import traceback
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

os.environ.setdefault("HF_HUB_OFFLINE", "1")

MAX_BODY = 200_000
CACHE_SIZE = 2000


def ai_parts(text, passages):
    """AI-labelled ranges of the input as [start, end, label], in UTF-16 units for JavaScript."""
    utf16 = [0]
    for c in text:
        utf16.append(utf16[-1] + (2 if ord(c) > 0xFFFF else 1))
    return [
        [utf16[start], utf16[end], segment["label"]]
        for passage in passages
        for segment in passage["segments"]
        if segment["label"] != "H"
        for start, end in segment["source_ranges"]
    ]


class Server(ThreadingHTTPServer):
    allow_reuse_address = False  # on Windows, reuse would let a second copy share the port


class Scorer:
    def __init__(self, model_path, idle_seconds):
        self.model_path = model_path
        self.model = None
        self.lock = threading.Lock()
        self.cache = OrderedDict()
        self.scored = 0
        self.last_used = time.monotonic()
        self.ready = False  # becomes true once the model has loaded for the first time
        threading.Thread(target=self.first_load, args=(idle_seconds,), daemon=True).start()

    def first_load(self, idle_seconds):
        try:
            with self.lock:
                self.load()
        except Exception:
            traceback.print_exc()
            os._exit(1)
        self.last_used = time.monotonic()
        self.ready = True
        print("Ready.", flush=True)
        if idle_seconds > 0:
            self.unload_when_idle(idle_seconds)

    def load(self):
        from anagram.detector.checkpoints import load_model

        self.model = load_model(self.model_path, "cpu")

    def unload_when_idle(self, idle_seconds):
        while True:
            time.sleep(min(15, idle_seconds))
            with self.lock:
                if self.model is not None and time.monotonic() - self.last_used >= idle_seconds:
                    self.model = None
                    gc.collect()
                    print("Idle: model unloaded. It reloads when the next post needs checking.", flush=True)

    def score(self, text):
        with self.lock:  # one inference at a time; repeats come from the cache
            if text in self.cache:
                self.cache.move_to_end(text)
                return self.cache[text]
            if self.model is None:
                print("Reloading the model...", flush=True)
                self.load()
            from anagram.detector.inference import detect

            r = detect(self.model, text)
            self.last_used = time.monotonic()
            result = {
                "verdict": r["verdict"],
                "ai_share": r["ai_share"],
                "status": r["status"],
                "parts": ai_parts(text, r["passages"]),
            }
            self.scored += 1
            self.cache[text] = result
            if len(self.cache) > CACHE_SIZE:
                self.cache.popitem(last=False)
            return result


def make_handler(scorer, port):
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    class Handler(BaseHTTPRequestHandler):
        def allowed(self):
            # Keep websites out: only the extension (or a local tool sending no Origin).
            origin = self.headers.get("Origin")
            return self.headers.get("Host") in hosts and (
                origin is None or origin.startswith("chrome-extension://")
            )

        def reply(self, code, body):
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if not self.allowed():
                return self.reply(403, {"error": "forbidden"})
            if self.path != "/health":
                return self.reply(404, {"error": "not found"})
            self.reply(200, {"ok": True, "ready": scorer.ready, "scored": scorer.scored, "loaded": scorer.model is not None})

        def do_POST(self):
            if not self.allowed():
                return self.reply(403, {"error": "forbidden"})
            if self.path == "/stop":
                self.reply(200, {"ok": True})
                return threading.Thread(target=self.server.shutdown).start()
            if self.path != "/score":
                return self.reply(404, {"error": "not found"})
            try:
                size = int(self.headers.get("Content-Length", 0))
                if not 0 < size <= MAX_BODY:
                    return self.reply(413, {"error": "bad size"})
                text = json.loads(self.rfile.read(size))["text"]
                if not isinstance(text, str):
                    raise TypeError("text must be a string")
            except (ValueError, KeyError, TypeError) as e:
                return self.reply(400, {"error": str(e)})
            if not scorer.ready:
                return self.reply(503, {"error": "starting"})
            try:
                self.reply(200, scorer.score(text))
            except (ConnectionError, TimeoutError):
                pass  # the browser went away
            except Exception as e:
                self.reply(500, {"error": str(e)})

        def log_message(self, *args):
            pass  # never log what you read

    return Handler


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=str(Path(__file__).resolve().parent / "anagram-deps" / "anagram-0.4b"))
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument(
        "--idle-minutes",
        type=float,
        default=5,
        help="Free the model's memory after this long without a new post (0 = never)",
    )
    a = ap.parse_args()
    # Take the port before loading, so a second copy stops here instead of loading the model too.
    try:
        server = Server(("127.0.0.1", a.port), BaseHTTPRequestHandler)
    except OSError:
        raise SystemExit(f"Port {a.port} is in use. Anagram is probably already running.")
    print(f"Loading Anagram on http://127.0.0.1:{a.port}. Closing it or Ctrl+C stops it.", flush=True)
    server.RequestHandlerClass = make_handler(Scorer(a.model, a.idle_minutes * 60), a.port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
