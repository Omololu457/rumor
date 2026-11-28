"""
Entry point for Rumor.

Run this on the host computer:

    python run.py

Everyone else connects by opening a browser on the SAME WiFi network
and going to the address this prints, or by scanning the QR code shown
at http://<this-machine's-address>:8000/display
"""
import argparse
import sys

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


def main():
    parser = argparse.ArgumentParser(description="Start the Rumor game server.")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--new", action="store_true",
                        help="Throw away the saved match and uploaded photos and start fresh.")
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
    print("=" * 52)
    print("  RUMOR is starting up")
    print("=" * 52)
    print(f"  On THIS computer, open:   http://localhost:{port}/display")
    print(f"  Everyone ELSE, open:      http://{ip}:{port}")
    print("  (Put the /display page on a big screen so people can")
    print("   scan the QR code or read the address off it.)")
    print("=" * 52)
    uvicorn.run(app, host="0.0.0.0", port=port)


if __name__ == "__main__":
    main()
