"""Run the optional controller entirely on loopback, without opening a LAN listener."""
import json
import sys
import threading
from contextlib import ExitStack
from http.client import HTTPConnection
from pathlib import Path
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import serve


def request(server, path, data=None):
    conn = HTTPConnection("127.0.0.1", server.server_port, timeout=4)
    try:
        conn.request("GET" if data is None else "POST", path, None if data is None else json.dumps(data),
                     headers={"Content-Type": "application/json"})
        with conn.getresponse() as res:
            return res.status, res.read()
    finally:
        conn.close()


def start(stack, handler):
    server = stack.enter_context(serve.ThreadingHTTPServer(("127.0.0.1", 0), handler))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    stack.callback(server.shutdown)
    return server


with ExitStack() as stack:
    local = start(stack, serve.Handler)
    phone = start(stack, serve.PhoneHandler)
    serve.phone_url = "http://127.0.0.1:" + str(phone.server_port)
    for asset in ("/", "/phone.css", "/phone.js"):
        assert request(phone, asset)[0] == 200
    bikes = [model for model in json.loads(request(local, "/v1/models")[1]) if model.startswith("moto")]
    assert len(bikes) == 12
    for model in bikes:
        assert request(local, "/v1/frame", {"rpm": 8300, "gear": 3, "model": model})[0] == 200
        assert request(local, "/v1/control", {"model": model, "throttle": .7})[0] == 200
    for asset in serve.ASSETS:
        assert request(local, asset)[0] == 200, asset
    code, body = request(local, "/v1/pair", {})
    assert code == 200
    url = json.loads(body)["url"]
    token = urlsplit(url).fragment
    assert token
    code, qr = request(local, "/v1/qr")
    if code == 200:
        assert qr.startswith(b"\x89PNG")
        try:
            import cv2
            import numpy as np
        except ImportError:
            pass
        else:
            img = cv2.imdecode(np.frombuffer(qr, dtype=np.uint8), cv2.IMREAD_GRAYSCALE)
            assert cv2.QRCodeDetector().detectAndDecode(img)[0] == url
            print("QR decoded and matched")
    else:
        assert code == 501
    events = HTTPConnection("127.0.0.1", local.server_port, timeout=4)
    events.request("GET", "/v1/events")
    with events.getresponse() as res:
        assert res.readline().startswith(b": ready")
        res.readline()
        frame = {"throttle": .94, "brake": 0, "action": "up"}
        assert request(phone, "/control", dict(key=token, **frame))[0] == 200
        received = json.loads(res.readline()[6:])
        assert received == dict(controller=True, **frame), received
        assert json.loads(request(local, "/v1/pair")[1])["connected"]
        dash = {"speed": 105.4, "gear": 3, "rpm": 5230, "auto": True, "unit": "mi"}
        assert request(local, "/v1/dashboard", dash)[0] == 200
        feedback = json.loads(request(phone, "/control", dict(key=token, throttle=0))[1])
        assert feedback["dashboard"] == dash
        res.readline()
        assert json.loads(res.readline()[6:]) == {"throttle": 0, "controller": True}
        for event in ("valve", "pop", "lift"):
            payload = {"event": event, "speed": 78.3, "throttle": .41, "gear": 3}
            assert request(local, "/v1/frame", payload)[0] == 200
            res.readline()
            assert json.loads(res.readline()[6:]) == payload
        assert request(local, "/v1/unpair", {})[0] == 200
        assert not json.loads(request(local, "/v1/pair")[1])["url"]
        pedals = {"throttle": .7, "action": "down", "model": "motoCross"}
        code, reply = request(local, "/v1/control", pedals)
        assert code == 200 and json.loads(reply)["dashboard"] is None
        res.readline()
        assert json.loads(res.readline()[6:]) == dict(controller=True, local=True, **pedals)
        assert request(local, "/v1/dashboard", dict(local=True, **dash))[0] == 200
        assert json.loads(request(local, "/v1/control", {"throttle": 0, "brake": .3})[1])["dashboard"] == dash
        for bad in ({"throttle": -.1}, {"throttle": 0, "brake": 2}, {"throttle": .1, "model": "bad"}):
            assert request(local, "/v1/control", bad)[0] == 400
    events.close()
    print("Local relay and phone controller OK")
