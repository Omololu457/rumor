"""Who may host, checked through the web layer."""
import unittest
from types import SimpleNamespace

import tests  # noqa: F401  (points the database at a temp file)
import db
import server
from fastapi.testclient import TestClient


def conn(client="127.0.0.1", **headers):
    return SimpleNamespace(client=SimpleNamespace(host=client), headers={k.lower(): v for k, v in headers.items()})


class OnThisComputerTests(unittest.TestCase):
    def test_this_computer_is_the_host(self):
        self.assertTrue(server.on_this_computer(conn()))
        self.assertTrue(server.on_this_computer(conn("::1", origin="http://localhost:8000")))

    def test_others_are_not(self):
        self.assertFalse(server.on_this_computer(conn("192.168.1.50")))
        self.assertFalse(server.on_this_computer(conn(**{"cf-connecting-ip": "203.0.113.9"})))
        self.assertFalse(server.on_this_computer(conn(**{"x-forwarded-for": "203.0.113.9"})))
        self.assertFalse(server.on_this_computer(conn(origin="https://evil.example")))
        self.assertFalse(server.on_this_computer(SimpleNamespace(client=None, headers={})))


class WebTests(unittest.TestCase):
    def setUp(self):
        db.wipe_state()
        server.game.__init__()
        self.client = TestClient(server.app)

    def join(self, persona):
        self.client.cookies.clear()  # each join is a different phone
        response = self.client.post("/join", data={"persona_id": persona}, follow_redirects=False)
        self.assertEqual(response.status_code, 303)
        return response.cookies["player_id"]

    def test_phone_cannot_send_host_commands(self):
        pid = self.join("maya-adeyemi")
        with self.client.websocket_connect("/ws", headers={"cookie": f"player_id={pid}"}) as ws:
            ws.receive_json()
            for command in ("host_start", "host_reset", "host_end_game", "host_kick"):
                ws.send_json({"type": command, "phase": "lobby", "round": 0})
                reply = ws.receive_json()
                while "error" not in reply:  # skip state updates sent meanwhile
                    reply = ws.receive_json()
                self.assertEqual(reply, {"error": "Unknown game command."})
        self.assertEqual(len(server.game.state["players"]), 1)

    def test_remote_screen_is_read_only(self):
        self.join("maya-adeyemi")
        self.join("amara-okafor")
        # The test client is not this computer, so its screen must not host.
        with self.client.websocket_connect("/ws/screen") as ws:
            self.assertFalse(ws.receive_json()["you_are_host"])
            ws.send_json({"type": "host_start", "phase": "lobby", "round": 0})
        self.assertEqual(server.game.state["phase"], "lobby")

    def test_pages_load(self):
        for path in ("/", "/display", "/qr.png"):
            self.assertEqual(self.client.get(path).status_code, 200, path)

    def test_wifi_qr_only_on_this_computer(self):
        import os
        from unittest import mock
        env = {"RUMOR_WIFI_NAME": "Home; Wi-Fi", "RUMOR_WIFI_PASSWORD": "pa:ss"}
        with mock.patch.dict(os.environ, env):
            self.assertEqual(server.wifi_qr_payload(), r"WIFI:T:WPA;S:Home\; Wi-Fi;P:pa\:ss;;")
            with mock.patch.object(server, "on_this_computer", return_value=True):
                self.assertEqual(self.client.get("/wifi-qr.png").status_code, 200)
                self.assertIn("Home; Wi-Fi", self.client.get("/display").text)
            with mock.patch.object(server, "on_this_computer", return_value=False):
                self.assertEqual(self.client.get("/wifi-qr.png").status_code, 404)
                self.assertNotIn("wifi-qr.png", self.client.get("/display").text)
        self.assertEqual(self.client.get("/wifi-qr.png").status_code, 404)


if __name__ == "__main__":
    unittest.main()
