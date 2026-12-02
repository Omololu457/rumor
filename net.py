import socket

DEFAULT_PORT = 8000


def get_local_ip() -> str:
    """Best-effort guess at this machine's LAN IP (the one phones on the
    same WiFi can actually reach). Falls back to localhost if offline."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        # Doesn't actually send anything -- just forces the OS to pick
        # the network interface that would be used to reach the internet.
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
    except OSError:
        ip = "127.0.0.1"
    finally:
        s.close()
    return ip


def public_url():
    """The internet address set by `run.py --online`, or None on plain WiFi."""
    import os
    return os.environ.get("RUMOR_PUBLIC_URL") or None


def wifi_name():
    """The Wi-Fi name the host typed with `run.py --wifi`, or None."""
    import os
    return os.environ.get("RUMOR_WIFI_NAME") or None


def wifi_qr_payload():
    """The text a phone camera reads to join the host's Wi-Fi in one scan
    (the standard WIFI: format), or None when no Wi-Fi name was given."""
    import os
    name = wifi_name()
    if not name:
        return None
    password = os.environ.get("RUMOR_WIFI_PASSWORD") or ""

    def escape(value):
        for char in '\;,:"':
            value = value.replace(char, "\\" + char)
        return value

    security = "WPA" if password else "nopass"
    return f"WIFI:T:{security};S:{escape(name)};P:{escape(password)};;"
