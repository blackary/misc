"""Serve Christmas Family Feud and synchronize boards over HTTP."""

import argparse
import json
import re
import secrets
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
ROOM_PATH = re.compile(r"/api/rooms/([" + ALPHABET + r"]{4})")
ROOM_TTL = 12 * 60 * 60
ASSETS = {
    "/": ("index.html", "text/html"),
    "/game.js": ("game.js", "text/javascript"),
    "/style.css": ("style.css", "text/css"),
    "/questions.json": ("questions.json", "application/json"),
}


class GameServer(ThreadingHTTPServer):
    def __init__(self, address):
        super().__init__(address, Handler)
        self.rooms = {}
        self.lock = Lock()

    def get_request(self):
        connection, address = super().get_request()
        connection.settimeout(10)
        return connection, address


class Handler(BaseHTTPRequestHandler):
    def respond(self, status, payload, content_type="application/json"):
        if isinstance(payload, dict):
            payload = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        path = urlsplit(self.path).path
        if path in ASSETS:
            name, content_type = ASSETS[path]
            self.respond(200, (ROOT / name).read_bytes(), content_type)
            return
        if path == "/healthz":
            self.respond(200, {"status": "ok"})
            return
        match = ROOM_PATH.fullmatch(path)
        if match:
            with self.server.lock:
                room = self.server.rooms.get(match[1])
                view = room["view"] if room and room["expires"] > time.monotonic() else None
            if view is not None:
                self.respond(200, view)
                return
        self.respond(404, {"error": "Board not found"})

    def do_POST(self):
        path = urlsplit(self.path).path
        if path != "/api/rooms" and not ROOM_PATH.fullmatch(path):
            self.respond(404, {"error": "Board not found"})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 8192:
                raise ValueError
            view = json.loads(self.rfile.read(size))
            if not isinstance(view, dict) or not isinstance(view.get("slots"), list):
                raise ValueError
        except (ValueError, OSError):
            self.respond(400, {"error": "Invalid board state"})
            return

        now = time.monotonic()
        with self.server.lock:
            rooms = self.server.rooms
            if path == "/api/rooms":
                for code in list(rooms):
                    if rooms[code]["expires"] <= now:
                        del rooms[code]
                if len(rooms) >= 200:
                    status, result = 503, {"error": "Too many active games"}
                else:
                    code = "".join(secrets.choice(ALPHABET) for _ in range(4))
                    while code in rooms:
                        code = "".join(secrets.choice(ALPHABET) for _ in range(4))
                    token = secrets.token_urlsafe(24)
                    rooms[code] = {"token": token, "view": view, "expires": now + ROOM_TTL}
                    status, result = 201, {"code": code, "token": token}
            else:
                room = rooms.get(path.rsplit("/", 1)[-1])
                auth = self.headers.get("Authorization", "").encode()
                if not room or room["expires"] <= now:
                    status, result = 404, {"error": "Game expired"}
                elif not secrets.compare_digest(auth, ("Bearer " + room["token"]).encode()):
                    status, result = 403, {"error": "Host token required"}
                else:
                    room.update(view=view, expires=now + ROOM_TTL)
                    status, result = 200, {"status": "ok"}
        self.respond(status, result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    with GameServer(("0.0.0.0", args.port)) as server:
        server.serve_forever()
