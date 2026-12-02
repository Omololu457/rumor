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
import json
import threading
import time
import urllib.request
import webbrowser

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


CHROME_PATHS = (
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
)


def find_chrome():
    for path in CHROME_PATHS:
        if os.path.exists(path):
            return path
    for name in ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "chrome", "msedge"):
        found = shutil.which(name)
        if found:
            return found
    return None


SCREENS_JS = (
    'ObjC.import("AppKit"); const s = $.NSScreen.screens; const out = [];'
    'for (let i = 0; i < s.count; i++) { const f = s.objectAtIndex(i).frame;'
    'out.push([f.origin.x, f.origin.y, f.size.width, f.size.height,'
    'ObjC.unwrap(s.objectAtIndex(i).localizedName)]); } JSON.stringify(out)'
)


def tv_screen():
    """On a Mac with a TV or monitor plugged in as a second screen (not
    mirrored), return (left, top, name) of that screen so the big screen can
    open on it. None when there is only one screen."""
    if sys.platform != "darwin":
        return None
    try:
        raw = subprocess.run(["osascript", "-l", "JavaScript", "-e", SCREENS_JS],
                             capture_output=True, text=True, timeout=5).stdout
        screens = json.loads(raw)
    except (OSError, subprocess.SubprocessError, ValueError):
        return None
    if len(screens) < 2:
        return None
    main_height = screens[0][3]  # the first screen is the one with the menu bar
    others = [sc for sc in screens[1:] if "built-in" not in sc[4].lower()] or screens[1:]
    x, y, w, h, name = max(others, key=lambda sc: sc[2] * sc[3])
    # macOS measures from the bottom-left; Chrome wants the top-left.
    return int(x), int(main_height - (y + h)), name


def open_big_screen(port, tv):
    """Wait for the server to answer, then open the big screen on this
    computer. With tv=True it opens full screen (kiosk) in its own Chrome
    window that may play sound without a tap."""
    url = f"http://localhost:{port}/display"
    for _ in range(60):
        try:
            urllib.request.urlopen(url, timeout=1).close()
            break
        except OSError:
            time.sleep(0.5)
    chrome = find_chrome() if tv else None
    if chrome:
        profile = os.path.join(os.path.expanduser("~"), ".rumor-tv-browser")
        screen = tv_screen()
        place = [f"--window-position={screen[0] + 40},{screen[1] + 40}"] if screen else []
        subprocess.Popen(
            [chrome, f"--user-data-dir={profile}", "--kiosk", *place, "--no-first-run",
             "--no-default-browser-check", "--autoplay-policy=no-user-gesture-required",
             "--disable-features=Translate", f"{url}?tv=1"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        quit_keys = "Cmd+Q" if sys.platform == "darwin" else "Alt+F4"
        where = f" on {screen[2]}" if screen else ""
        print(f"  The big screen is open full screen{where}. {quit_keys} closes it.")
    else:
        if tv:
            print("  (No Chrome, Edge or Brave found for TV mode. Opening your normal browser;")
            print("   press F on the big screen for full screen.)")
        webbrowser.open(f"{url}?tv=1" if tv else url)


def firewall_warning():
    """On macOS, say so when the firewall would stop phones connecting."""
    tool = "/usr/libexec/ApplicationFirewall/socketfilterfw"
    if sys.platform != "darwin" or not os.path.exists(tool):
        return
    try:
        block_all = subprocess.run([tool, "--getblockall"], capture_output=True, text=True, timeout=5).stdout
        state = subprocess.run([tool, "--getglobalstate"], capture_output=True, text=True, timeout=5).stdout
    except (OSError, subprocess.SubprocessError):
        return
    if "enabled" in block_all.lower() and "disabled" not in block_all.lower():
        print("  WARNING: the Mac firewall blocks all incoming connections, so phones")
        print("  can't join. Turn off \"Block all incoming connections\" in")
        print("  System Settings > Network > Firewall > Options.")
    elif "enabled" in state.lower():
        print("  If macOS asks whether Python may accept incoming connections, click Allow.")


def main():
    parser = argparse.ArgumentParser(description="Start the Rumor game server.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--new", action="store_true",
                        help="Throw away the saved match and uploaded photos and start fresh.")
    parser.add_argument("--online", action="store_true",
                        help="Open a free internet link so phones can join from any WiFi or mobile data.")
    parser.add_argument("--tv", action="store_true",
                        help="Open the big screen full screen (for a TV), with sound on.")
    parser.add_argument("--no-open", action="store_true",
                        help="Don't open the big screen automatically.")
    parser.add_argument("--wifi", metavar="NAME",
                        help="Your Wi-Fi name, shown on the big screen so guests know which network to join.")
    parser.add_argument("--wifi-password", metavar="PASSWORD",
                        help="With --wifi: the big screen also shows a QR code that joins the Wi-Fi in one scan.")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("--port must be between 1 and 65535")

    if args.new:
        start_fresh()
    if args.wifi_password and not args.wifi:
        parser.error("--wifi-password needs --wifi NAME too")
    if args.wifi:
        os.environ["RUMOR_WIFI_NAME"] = args.wifi
        if args.wifi_password:
            os.environ["RUMOR_WIFI_PASSWORD"] = args.wifi_password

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
    if not args.no_open:
        print("  Opening the big screen on this computer now.")
    print("  (Put the /display page on a big screen so people can")
    print("   scan the QR code or read the address off it.)")
    if args.tv:
        print("  TV tip: plug in the TV (or AirPlay to it) and mirror this")
        print("  screen, or make the TV the main display in System Settings.")
    firewall_warning()
    print("=" * 52)
    if not args.no_open:
        threading.Thread(target=open_big_screen, args=(port, args.tv), daemon=True).start()
    try:
        uvicorn.run(app, host="0.0.0.0", port=port)
    finally:
        if tunnel:
            tunnel.terminate()
        if awake:
            awake.terminate()


if __name__ == "__main__":
    main()
