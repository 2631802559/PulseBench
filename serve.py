"""PulseBench local application and optional, limited phone controller."""
import argparse
import io
import ipaddress
import json
import secrets
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
ASSETS = {"/index.html": "text/html", "/motorcycles.html": "text/html", "/style.css": "text/css",
          "/mark.svg": "image/svg+xml", "/app.webmanifest": "application/manifest+json",
          "/icon-192.png": "image/png", "/icon-512.png": "image/png"}
ASSETS.update({f"/{file}.js": "text/javascript" for file in
               ("engine", "drive", "ui", "garage", "inputs", "clips", "extras", "sw", "languages", "recorder")})
MODELS = ("four", "turbo4", "inline5", "turbo5", "inline6", "rotary", "rotaryT",
          "flat4", "flat4T", "flat6",
          "six", "ten", "twelve", "eight", "flatplane8", "big8", "super8", "race10",
          "moto125", "moto2T", "moto450", "moto180", "moto270", "motoV2",
          "motoBoxer", "motoTriple", "motoI4", "motoCross", "motoV4", "motoSix")
ready = threading.Condition()
latest = None
pair_key = ""
expires = 0
phone_url = ""
paired_at = 0
dashboard = None
dashboard_at = 0
control_source = None
control_at = 0


def validate(data, controller=None):
    if not isinstance(data, dict):
        raise ValueError
    ranges = {"rpm": 30000, "throttle": 1, "brake": 1, "speed": 600, "gear": 8, "boost": 1}
    if controller:
        if "throttle" not in data:
            raise ValueError
        ranges = {"throttle": 1, "brake": 1}
    elif "rpm" not in data and "speed" not in data:
        raise ValueError
    clean = {}
    for key, maximum in ranges.items():
        if key in data:
            value = data[key]
            if type(value) not in (int, float) or not 0 <= value <= maximum:
                raise ValueError
            if key == "gear" and type(value) is not int:
                raise ValueError
            clean[key] = value
    if controller:
        clean["controller"] = True
        if controller == "local":
            clean["local"] = True
            if "model" in data:
                if data["model"] not in MODELS:
                    raise ValueError
                clean["model"] = data["model"]
        if "action" in data:
            if data["action"] not in ("up", "down", "valve", "pop", "auto", "neutral", "manual"):
                raise ValueError
            clean["action"] = data["action"]
    else:
        if "event" in data:
            if data["event"] not in ("valve", "pop", "lift"):
                raise ValueError
            clean["event"] = data["event"]
        if "model" in data:
            if data["model"] not in MODELS:
                raise ValueError
            clean["model"] = data["model"]
    for key in (("rev",) if controller else ("cut", "limiter", "rev")):
        if key in data:
            if type(data[key]) is not bool:
                raise ValueError
            clean[key] = data[key]
    return clean


class Handler(BaseHTTPRequestHandler):
    def local(self):
        host = f"127.0.0.1:{self.server.server_port}"
        origin = self.headers.get("Origin")
        if self.headers.get("Host") != host or origin not in (None, "http://" + host):
            self.send_error(403)
            return False
        return True

    def reply(self, data, mime="application/json"):
        self.send_response(200)
        self.send_header("Content-Type", mime + ("" if mime == "image/png" else "; charset=utf-8"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy",
                         "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; "
                         "worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, data):
        self.reply(json.dumps(data).encode())

    def do_GET(self):
        if not self.local():
            return
        key = self.path.split("?", 1)[0]
        if key == "/":
            key = "/index.html"
        if key in ASSETS and (ROOT / key[1:]).is_file():
            self.reply((ROOT / key[1:]).read_bytes(), ASSETS[key])
        elif key == "/v1/models":
            self.send_json(MODELS)
        elif key == "/v1/events":
            self.events()
        elif key == "/v1/pair":
            self.pair_status()
        elif key == "/v1/qr" and pair_key and time.monotonic() < expires:
            try:
                import qrcode
                image = qrcode.make(phone_url + "/#" + pair_key)
                out = io.BytesIO()
                image.save(out, format="PNG")
                self.reply(out.getvalue(), "image/png")
            except ImportError:
                self.send_error(501)
        else:
            self.send_error(404)

    def pair_status(self):
        now = time.monotonic()
        valid = pair_key and expires > now
        self.send_json({"enabled": bool(phone_url), "connected": bool(valid and paired_at > now - 2),
                        "url": phone_url + "/#" + pair_key if valid else "",
                        "seconds": max(0, int(expires - now))})

    def events(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        sent = latest
        try:
            self.wfile.write(b": ready\n\n")
            self.wfile.flush()
            while True:
                with ready:
                    changed = ready.wait_for(lambda: latest is not sent, timeout=3)
                    sent = latest
                self.wfile.write(sent if changed else b": alive\n\n")
                self.wfile.flush()
        except (ConnectionError, TimeoutError):
            pass

    def body(self):
        if self.headers.get_content_type() != "application/json":
            self.send_error(415)
            return None
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= 1024:
                raise ValueError
            self.connection.settimeout(3)
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError
            return data
        except (TypeError, ValueError, RecursionError, TimeoutError):
            self.send_error(400)
            return None

    def publish(self, data, controller=None):
        global latest, control_source, control_at, dashboard
        try:
            payload = json.dumps(validate(data, controller)).encode()
        except (TypeError, ValueError):
            return self.send_error(400, "Invalid telemetry")
        result = {"ok": True}
        with ready:
            now = time.monotonic()
            if controller != control_source or now - control_at > .55:
                dashboard = None
            control_source, control_at = controller, now
            if controller:
                result["dashboard"] = dashboard if now - dashboard_at < .55 else None
            latest = b"data: " + payload + b"\n\n"
            ready.notify_all()
        self.send_json(result)

    def do_POST(self):
        global pair_key, expires, paired_at, dashboard, dashboard_at
        if not self.local():
            return
        data = self.body()
        if data is None:
            return
        if self.path == "/v1/frame":
            return self.publish(data)
        if self.path == "/v1/control":
            return self.publish(data, "local")
        if self.path == "/v1/dashboard":
            # Feedback belongs only to the controller currently driving the simulator.
            with ready:
                now = time.monotonic()
                sender = "local" if data.get("local") is True else "phone"
                if sender != control_source or now - control_at > .55:
                    return self.send_error(409)
                if sender == "phone" and (not pair_key or now >= expires or now - paired_at > 2):
                    return self.send_error(409)
                try:
                    frame = validate(data)
                    if not {"rpm", "speed", "gear"} <= frame.keys() or data.get("unit") not in ("km", "mi"):
                        raise ValueError
                    dashboard = {k: data[k] for k in ("rpm", "speed", "gear", "unit")}
                    dashboard["auto"] = data.get("auto") is True
                    dashboard_at = now
                except (TypeError, ValueError):
                    return self.send_error(400)
            return self.send_json({"ok": True})
        if self.path in ("/v1/pair", "/v1/unpair") and phone_url:
            with ready:
                pair_key = secrets.token_urlsafe(18) if self.path == "/v1/pair" else ""
                expires = time.monotonic() + 3600 if pair_key else 0
                paired_at = 0
                dashboard = None
                dashboard_at = 0
            return self.pair_status()
        self.send_error(404)

    def log_request(self, code="-", size="-"):
        if code != 200:
            super().log_request(code, size)


class PhoneHandler(Handler):
    """Separate listener. Exposes only controller files and pedal events."""
    def allowed(self):
        if (self.headers.get("Host") != phone_url[7:] or
                self.headers.get("Origin") not in (None, phone_url)):
            self.send_error(403)
            return False
        return True

    def do_GET(self):
        if not self.allowed():
            return
        routes = {"/": ("phone.html", "text/html"), "/phone.js": ("phone.js", "text/javascript"),
                  "/phone.css": ("phone.css", "text/css"), "/mark.svg": ("mark.svg", "image/svg+xml")}
        if self.path not in routes:
            return self.send_error(404)
        file, mime = routes[self.path]
        self.reply((ROOT / file).read_bytes(), mime)

    def do_POST(self):
        global paired_at
        if not self.allowed():
            return
        if self.path != "/control":
            return self.send_error(404)
        data = self.body()
        if data is None:
            return
        token = data.get("key")
        with ready:
            if (not pair_key or time.monotonic() >= expires or not isinstance(token, str)
                    or not token.isascii() or not secrets.compare_digest(token, pair_key)):
                return self.send_error(403)
            paired_at = time.monotonic()
            self.publish(data, "phone")


def private_address(value):
    ip = ipaddress.IPv4Address(value)
    if not any(ip in ipaddress.ip_network(block) for block in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")):
        raise argparse.ArgumentTypeError("Use this computer's private LAN IPv4 address.")
    return str(ip)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8956)
    parser.add_argument("--no-open", action="store_true")
    parser.add_argument("--phone", type=private_address, help="Enable controller on a private LAN IP")
    parser.add_argument("--phone-port", type=int, default=8957)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        if args.phone:
            phone = ThreadingHTTPServer((args.phone, args.phone_port), PhoneHandler)
            phone_url = f"http://{args.phone}:{phone.server_port}"
            threading.Thread(target=phone.serve_forever, daemon=True).start()
            print("Phone controller:", phone_url, flush=True)
        print("PulseBench", url, "Ctrl+C to exit", flush=True)
        if not args.no_open:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            if args.phone:
                phone.shutdown()
                phone.server_close()
