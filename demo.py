"""Send a twelve-second acceleration, coast and braking run on loopback."""
import argparse
import json
import math
import time
from http.client import HTTPConnection


def run(port, model, rpm_mode, pedals=False):
    client = HTTPConnection("127.0.0.1", port, timeout=3)
    t0 = time.monotonic()
    feedback = False
    path = "/v1/control" if pedals else "/v1/frame"
    try:
        for i in range(241):
            t = i / 20
            gas = min(1, t * 2) if t < 6.5 else 0
            speed = 150 * math.sin(min(t, 6.5) * math.pi / 14)
            speed = max(0, speed - max(0, t - 6.5) * 5 - max(0, t - 8) * 35)
            data = {"speed": round(speed, 2), "throttle": gas,
                    "brake": .85 if t > 8 and speed > 0 else 0}
            if pedals:
                data = {"throttle": gas, "brake": 1 if t > 7.3 else 0}
                if i == 0:
                    data["action"] = "auto"
                if i == 135:
                    data["action"] = "valve"
            elif rpm_mode:
                data = {"rpm": round(860 + 5600 * math.sin(math.pi * t / 12) ** 2),
                        "throttle": round(math.sin(math.pi * t / 12) ** 2, 3)}
            if model:
                data["model"] = model
            client.request("POST", path, json.dumps(data), {"Content-Type": "application/json"})
            with client.getresponse() as response:
                if response.status != 200:
                    raise RuntimeError(f"HTTP {response.status} {response.reason}")
                dash = json.load(response).get("dashboard")
                if dash:
                    feedback = True
                    if i % 10 == 0:
                        print(f"{t:4.1f}s  {dash['speed']:5.1f} km/h  gear {dash['gear']}  {dash['rpm']:5.0f} RPM")
            time.sleep(max(0, t0 + (i+1)/20 - time.monotonic()))
    finally:
        client.close()
    if pedals and not feedback:
        raise SystemExit("No live dashboard. Select External and start the engine in the local app.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("port", type=int, nargs="?", default=8956)
    parser.add_argument("model", nargs="?")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--pedals", action="store_true", help="Drive by pedal input and display live dashboard replies")
    mode.add_argument("--rpm", action="store_true", help="Send RPM and throttle only")
    args = parser.parse_args()
    run(args.port, args.model, args.rpm, args.pedals)
