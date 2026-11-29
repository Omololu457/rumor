"""
Entry point for Rumor.

Run this on the host computer:

    python run.py

Everyone else connects by opening a browser on the SAME WiFi network
and going to the address this prints, or by scanning the QR code shown
at http://<this-machine's-address>:8000/display
"""
import argparse
import os
import re
import shutil
import subprocess
import sys
import threading
import time

from net import DEFAULT_PORT, get_local_ip


def start_fresh():
    import os
    import db
    db.wipe_state()
    uploads = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static", "uploads")
    if os.path.isdir(uploads):
        for entry in os.scandir(uploads):
            if entry.is_file() and not entry.name.startswith("."):
                os.remove(entry.path)
    print("Cleared the saved match and uploaded photos.")


def start_tunnel(port):
    """Start a free Cloudflare quick tunnel to this server and return
    (process, public https URL). Needs `cloudflared` and an internet connection."""
    exe = shutil.which("cloudflared") or "/opt/homebrew/bin/cloudflared"
    if not os.path.exists(exe):
        raise SystemExit(
            "--online needs Cloudflare's free tunnel tool. Install it with:\n"
            "    brew install cloudflared\n"
            "(or see https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)"
        )
    proc = subprocess.Popen(
        [exe, "tunnel", "--no-autoupdate", "--url", f"http://localhost:{port}"],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
    )
    found = {}
    ready = threading.Event()

    def watch():
        for line in proc.stdout:
            match = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
            if match and "url" not in found and not match.group(0).startswith("https://api."):
                found["url"] = match.group(0)
                ready.set()
        ready.set()  # tunnel process ended

    threading.Thread(target=watch, daemon=True).start()
    ready.wait(45)
    if "url" not in found:
        proc.terminate()
        raise SystemExit(
            "Couldn't open the internet link. Check this computer is online and try again,\n"
            "or run without --online to play over WiFi."
        )
    return proc, found["url"]


def main():
    parser = argparse.ArgumentParser(description="Start the Rumor game server.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--new", action="store_true",
                        help="Throw away the saved match and uploaded photos and start fresh.")
    parser.add_argument("--online", action="store_true",
                        help="Open a free internet link so phones can join from any WiFi or mobile data.")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")

    if args.new:
        start_fresh()

    try:
        import uvicorn
        from server import app
    except ModuleNotFoundError as error:
        raise SystemExit(
            f"Python could not import {error.name}. Install Rumor's dependencies with:\n"
            f'    "{sys.executable}" -m pip install -r requirements.txt\n'
            "Then start Rumor with the same interpreter."
        ) from error

    ip = get_local_ip()
    port = args.port
    # A sleeping laptop freezes the game for every phone and blanks the big
    # screen, so keep the Mac (and its display) awake while the server runs.
    awake = None
    if sys.platform == "darwin" and shutil.which("caffeinate"):
        awake = subprocess.Popen(["caffeinate", "-dims", "-w", str(os.getpid())])
    tunnel = None
    if args.online:
        print("Opening the internet link (takes a few seconds)...")
        tunnel, url = start_tunnel(port)
        os.environ["RUMOR_PUBLIC_URL"] = url
        # Cloudflare needs a moment before a brand-new link answers.
        time.sleep(3)
    print("=" * 52)
    print("  RUMOR is starting up")
    print("=" * 52)
    print(f"  On THIS computer, open:   http://localhost:{port}/display")
    if tunnel:
        print(f"  Everyone ELSE, open:      {url}")
        print("  (Works on any WiFi or mobile data. Keep this window open.)")
    else:
        print(f"  Everyone ELSE, open:      http://{ip}:{port}")
    if awake:
        print("  This Mac will stay awake until you stop the server.")
    print("  (Put the /display page on a big screen so people can")
    print("   scan the QR code or read the address off it.)")
    print("=" * 52)
    try:
        uvicorn.run(app, host="0.0.0.0", port=port)
    finally:
        if tunnel:
            tunnel.terminate()
        if awake:
            awake.terminate()


if __name__ == "__main__":
    main()
