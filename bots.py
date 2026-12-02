"""
Practice bots for Rumor: fill the table with computer players so you can test
a full game without rounding up a crowd.

Start the game server first, open /display on this computer (it is the host),
then in a second terminal:

    python bots.py 5                      # add 5 bots to the game on this computer
    python bots.py 8 --url https://xyz.trycloudflare.com   # a game started with --online
    python bots.py 4 --host-start         # start the game once the bots are in

Bots pick free characters, spread and investigate rumors at human-ish speed,
hand out Snake and Honesty points, sometimes call the source, and react with
emoji. Press Ctrl+C to stop them (their seats free up in the lobby after a
few minutes, or the host can open a new lobby).
"""
import argparse
import asyncio
import http.cookies
import json
import os
import random
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid

try:
    import websockets
except ModuleNotFoundError:
    raise SystemExit('Bots need the game\'s dependencies. Run: python -m pip install -r requirements.txt')

HERE = os.path.dirname(os.path.abspath(__file__))
REACTIONS = ["😱", "🫢", "🐍", "💀", "😂", "🔥", "🙏🏾", "👀"]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def join(base, persona_id):
    """Claim a character the same way the join form does. Returns the player cookie or None."""
    boundary = uuid.uuid4().hex
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"persona_id\"\r\n\r\n{persona_id}\r\n"
            f"--{boundary}--\r\n").encode()
    request = urllib.request.Request(f"{base}/join", data=body, method="POST",
                                     headers={"Content-Type": f"multipart/form-data; boundary={boundary}",
                                              "User-Agent": "rumor-practice-bot"})
    opener = urllib.request.build_opener(NoRedirect)
    try:
        response = opener.open(request, timeout=15)
    except urllib.error.HTTPError as error:
        response = error  # the 303 redirect lands here
    cookie = http.cookies.SimpleCookie(response.headers.get("Set-Cookie", ""))
    return cookie["player_id"].value if "player_id" in cookie else None


class Bot:
    def __init__(self, base, pid, name):
        self.base = base
        self.pid = pid
        self.name = name
        self.state = None
        self.ws = None
        self.planned = None  # (phase, round) we've already scheduled a move for
        self.last_seq = None

    def log(self, text):
        print(f"  [{self.name}] {text}", flush=True)

    async def send(self, message):
        if self.ws:
            await self.ws.send(json.dumps(message))

    async def run(self):
        scheme = "wss" if self.base.startswith("https") else "ws"
        url = f"{scheme}://{urllib.parse.urlsplit(self.base).netloc}/ws"
        failures = 0
        while failures < 5:
            try:
                async with websockets.connect(url, extra_headers={"Cookie": f"player_id={self.pid}"},
                                              open_timeout=20, ping_interval=20) as ws:
                    self.ws = ws
                    failures = 0
                    async for raw in ws:
                        data = json.loads(raw)
                        if "phase" in data:
                            if not any(p.get("is_you") for p in data.get("players", [])):
                                self.log("lost my seat (lobby was reset). Leaving.")
                                return
                            self.state = data
                            await self.on_update()
            except (OSError, websockets.WebSocketException, asyncio.TimeoutError):
                failures += 1
                await asyncio.sleep(2)
        self.log("can't reach the server any more. Leaving.")

    async def on_update(self):
        s = self.state
        await self.maybe_react(s)
        key = (s["phase"], s["round_number"])
        if s["phase"] in ("lobby", "gameover"):
            self.planned = None  # a rematch replays round 1, so forget old plans
        if s["phase"] == "action" and not s.get("i_have_acted") and self.planned != key:
            self.planned = key
            asyncio.create_task(self.later(key, self.act))
        if s["phase"] == "vote" and not s.get("i_have_voted") and self.planned != key:
            self.planned = key
            asyncio.create_task(self.later(key, self.vote))

    async def later(self, key, move):
        """Wait a human-ish amount of time, but always move before the timer runs out."""
        remaining = self.state.get("time_remaining") or 30
        await asyncio.sleep(random.uniform(3, max(4, min(20, remaining - 4))))
        if self.state and (self.state["phase"], self.state["round_number"]) == key:
            await move()

    async def act(self):
        s = self.state
        spreadable = [r for r in s["rumors"] if r.get("held_by_you") and r.get("spread_targets")]
        unknown = [r for r in s["rumors"] if not r.get("your_intel")]
        base = {"type": "action", "phase": s["phase"], "round": s["round_number"]}
        names = {p["id"]: p["name"] for p in s["players"]}
        if spreadable and (random.random() < 0.7 or not unknown):
            rumor = random.choice(spreadable)
            target = random.choice(rumor["spread_targets"])
            self.log(f"spreads a rumor to {names.get(target, 'someone')}")
            await self.send({**base, "action": "spread", "rumor_id": rumor["id"], "target_id": target})
        elif unknown:
            rumor = random.choice(unknown)
            self.log("investigates a rumor")
            await self.send({**base, "action": "investigate", "rumor_id": rumor["id"]})

    async def vote(self):
        s = self.state
        others = [p["id"] for p in s["players"] if not p.get("is_you")]
        if not others:
            return
        ballot = {pid: {"snake": 0, "honesty": 0} for pid in others}
        budget = s.get("vote_budget", 3)
        limit = s.get("vote_point_limit", 3)
        for category in ("snake", "honesty"):
            for _ in range(budget):
                choices = [pid for pid in others if ballot[pid][category] < limit]
                ballot[random.choice(choices)][category] += 1
        accusable = [r for r in s["rumors"] if r.get("accusable")]
        if accusable and not s.get("i_have_accused") and random.random() < 0.35:
            rumor = random.choice(accusable)
            self.log("calls the source on a rumor")
            await self.send({"type": "accuse", "phase": s["phase"], "round": s["round_number"],
                             "rumor_id": rumor["id"], "suspect_id": random.choice(others)})
            await asyncio.sleep(1)
        self.log("casts a ballot")
        await self.send({"type": "vote", "phase": s["phase"], "round": s["round_number"], "ballot": ballot})

    async def maybe_react(self, s):
        newest = max([e.get("seq", 0) for e in s.get("rumor_feed", [])], default=0)
        fresh = self.last_seq is not None and newest > self.last_seq
        self.last_seq = newest
        if fresh and random.random() < 0.3:
            await asyncio.sleep(random.uniform(0.3, 2))
            await self.send({"type": "react", "emoji": random.choice(REACTIONS)})


async def start_when_ready(base, total):
    """Press the host's Start button through the big-screen connection. Only
    works when the bots run on the computer hosting the game."""
    scheme = "wss" if base.startswith("https") else "ws"
    url = f"{scheme}://{urllib.parse.urlsplit(base).netloc}/ws/screen"
    async with websockets.connect(url, open_timeout=20) as ws:
        async for raw in ws:
            view = json.loads(raw)
            if "phase" not in view:
                continue
            if not view.get("you_are_host"):
                print("--host-start only works on the computer running the game (use a localhost --url).")
                return
            if view["phase"] == "lobby" and len(view["players"]) >= total:
                await asyncio.sleep(2)
                print("Everyone's here. Starting the game.", flush=True)
                await ws.send(json.dumps({"type": "host_start", "phase": "lobby", "round": view["round_number"]}))
                return


async def main():
    parser = argparse.ArgumentParser(description="Add practice bots to a Rumor game.")
    parser.add_argument("count", type=int, help="How many bots to add (1-29).")
    parser.add_argument("--url", default="http://localhost:8000",
                        help="The game's address (default http://localhost:8000).")
    parser.add_argument("--host-start", action="store_true",
                        help="Start the game as the host once all bots have joined (bots on the host computer only).")
    args = parser.parse_args()
    if not 1 <= args.count <= 29:
        parser.error("count must be between 1 and 29")
    base = args.url.rstrip("/")

    with open(os.path.join(HERE, "personas.json")) as f:
        personas = json.load(f)
    random.shuffle(personas)

    bots = []
    for persona in personas:
        if len(bots) == args.count:
            break
        try:
            pid = join(base, persona["id"])
        except (OSError, urllib.error.URLError) as error:
            raise SystemExit(f"Couldn't reach the game at {base} ({error}). Is the server running?")
        if pid:  # no cookie means the character was taken or the game already started
            bots.append(Bot(base, pid, persona["name"]))
            print(f"Joined as {persona['name']}", flush=True)
    if not bots:
        raise SystemExit("No bots could join. The game may have already started, or every character is taken.")
    if len(bots) < args.count:
        print(f"Only {len(bots)} bots could join (not enough free characters).")
    print(f"\n{len(bots)} bots are at the table. Press Ctrl+C to stop them.\n", flush=True)
    jobs = [bot.run() for bot in bots]
    if args.host_start:
        jobs.append(start_when_ready(base, len(bots)))
    await asyncio.gather(*jobs)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nBots stopped.")
        sys.exit(0)
