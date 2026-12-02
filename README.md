# Rumor

A social deduction party game about gossip and reputation. One computer runs
the server; everyone else joins from their phone's browser over the same
WiFi network.

## Requirements

- Python 3.10+
- Everyone's device on the **same WiFi network** as the host computer

## Setup

```bash
pip install -r requirements.txt
```

## Running a game

```bash
python run.py
```

To throw away the saved match and every uploaded photo, start with
`python run.py --new`. If port 8000 is occupied, use `python run.py --port 8001`.

**Playing somewhere with locked-down WiFi (church, school, office)?** Start with
`python run.py --online`. It opens a free Cloudflare link (install once with
`brew install cloudflared`) and puts that `https://….trycloudflare.com` address
in the QR code, so phones can join from any WiFi or their own mobile data. The
host computer needs internet, and the link changes every time you start. Anyone
with the link can join, so only share it in the room. The startup
addresses and QR code use the chosen port.

This prints something like:

```
On THIS computer, open:   http://localhost:8000/display
Everyone ELSE, open:      http://192.168.1.42:8000
```

- Open `/display` on the host computer (or cast it to a TV) — it shows a QR
  code and the address so everyone else can join from their phone.
- Everyone else opens that address, filters the roster by Female or Male,
  and claims an available character. A photo is optional. After picking
  one, drag and zoom (slider, pinch, or scroll) to frame it. Tap any
  player's photo in the game to see it larger.
- **The computer running the game is the Host.** Its `/display` page shows
  the host controls (mature-rumor switch, start the game, end a round early,
  end the game, clear the lobby). Everyone watches that screen; each phone
  only shows its own player's private board. The controls only appear on a
  browser on this computer (`localhost` or its own address), never on a
  phone or through the `--online` link.
- The host's "Clear lobby" and "Open a new lobby" buttons reset
  everything, including uploaded photos.
- Game data is saved to `rumor_game.db` (SQLite) as it goes, so if the
  server restarts mid-game, restarting `python run.py` picks back up where
  it left off. Only a match in progress is kept: a restart throws away an
  old lobby or finished game, and its photos.
- Lobby seats whose screen has been closed for 3 minutes are released, so
  test players don't linger.
- Every round has a random **campus event** (Owambe weekend, Exam week,
  Snake season, NEPA took light, the aunty network…) that bends the rules
  for that round. Edit them in `events.py`.
- **Call the source**: once per vote, guess who started a rumor. Right is
  +2 for you and −2 for them, announced to everyone; wrong is −1.
- Live **emoji reactions** float up on every screen, and the game ends with
  **campus awards** like Snake of the Year and Patient Zero.
- **Big screen** (`/display`): put it on a TV or projector. It shows the
  QR and roster in the lobby, then a live board with the clock, public
  rumors, standings and a news ticker, and a drumroll reveal at the end.
  Tap "Sound off" once for synthesized suspense sound (heartbeat countdown,
  stings, drumroll). It only receives public information.
- Light and dark mode: follows the phone's setting, with a sun/moon toggle
  in the top bar. "Breaking gist" alerts pop up (and buzz the phone) when a
  rumor goes public, goes Red, or is exposed.

## Project layout

```
rumor/
├── run.py                  entry point — run this
├── requirements.txt
├── server.py               FastAPI routes and WebSocket
├── game_state.py           phases, actions, and voting
├── scoring.py              scoring and investigation odds
├── rumors.py               rumor assignment and tiers
├── objectives.py           secret objective assignment and checks
├── db.py                   SQLite persistence
├── net.py                  LAN address for the QR code
├── rumor_pool.json          rumor templates
├── objective_pool.json      secret objective templates
├── personas.json            roster and private character cards
├── personas.py              public and private character views
├── static/
│   ├── css/style.css        the whole visual design
│   ├── js/                    character picker and player screen
│   └── uploads/               player photos land here
└── templates/
    ├── join.html             character creation
    ├── display.html           QR code / address screen for a TV or laptop
    └── game.html               the main phone screen (all phases)
```

## How to play

1. Claim one of 30 characters. Your private card shows your role, its ability, a roleplay motive and any hidden relationship. The host can switch mature rumors (assault, forced abortion, cult violence, death, murder, relapse) off in the lobby and starts once at least two people have joined. Everyone gets a scored secret objective.
2. A match lasts 5 rounds. Each player starts holding about two rumors nobody else knows. In the 75-second action phase you can **spread** a rumor you've heard to someone who hasn't heard it yet (+2 Influence), or **investigate** any rumor you can see. A successful investigation privately tells you whether the rumor is true. A false rumor gets exposed and earns you 3 Reputation. Investigation odds improve with Influence.
3. Rumors start Green and private. At three listeners a rumor turns Yellow, goes public, and costs each subject 1 Reputation. At five it turns Red and costs them 2 more.
4. In the 45-second vote you must hand out exactly 3 Snake points (−1 Reputation each) and 3 Honesty points (+1 each) to other players. Not voting costs 1 Reputation.
5. Each role has one passive ability: Investigator +15% investigation odds; Rumor Source +1 Influence per spread; Saboteur's tier changes cost subjects 1 more; Secret Couple ignores the first rumor hit; Opportunist +2 per debunk; Social Climber takes no Reputation loss from Snake points.
6. After round 5, or when the host ends early, completed objectives add 4 Reputation. The final screen reveals the paper trail: who started each rumor, who passed it along, and whether it was true.

## Tuning the game

The rumor pool is rich-kid scandal gossip: crashed cars pinned on the
driver, drugs, affairs, sugar daddies, bought admissions, blackmail, insider
trading, and family money making problems disappear until they don't. Each
match pulls at least one rumor from each featured category in `rumors.py`.
The host's mature switch removes sexual assault, forced abortion, cult violence, death, murder, and rehab rumors.

- Edit `rumor_pool.json` to change the rumor pool. Templates use `{subject}` and optionally `{subject2}`, a `truth_status` of `"True"`, `"Semi-True"`, or `"False"`, a `category`, and `subjects_needed` of 1 or 2.
- Character faces live in `static/personas/<character-id>.jpg` (square, 400px). They are AI-generated portraits of people who don't exist. To swap one, replace the file with the same name. A player's uploaded photo replaces the face while they hold that character.
- Edit `objective_pool.json` to change the private objective pool.
- Edit `personas.json` to update the character roster and private roleplay cards. Rumors use the names of players' selected characters.
- Adjust scoring, vote budget, and investigation odds in `scoring.py`; tier thresholds and the mature-category list in `rumors.py`; role abilities in `personas.py`; and phase durations and round count in `game_state.py`.

### Card animations

Rumors, results and awards are drawn as thick cardboard cards. New rumors are
dealt face-down and flip over, a rumor that escalates to Yellow or Red flips
again, spreading a rumor flicks a card across the screen to the person you told,
investigating holds the card up and turns it, ballots fly off sealed, and the
final standings are dealt from last place up. Cards tilt toward your finger or
mouse. All of it is plain CSS 3D (`static/js/cards3d.js`) and switches off for
anyone whose phone is set to reduce motion.

### Playing on a TV

    python run.py --tv --wifi "Your Wi-Fi" --wifi-password "your-password"

- `--tv` opens the big screen full screen in its own Chrome (or Edge/Brave)
  window with sound already on. Plug the TV into this computer (HDMI or
  AirPlay) and mirror the screen. Cmd+Q closes it.
- `--wifi` shows your Wi-Fi name on the TV; add `--wifi-password` and the TV
  also shows a QR code that joins the Wi-Fi in one scan, next to the code that
  opens the game. That QR is only ever shown on this computer.
- Without `--tv`, `run.py` still opens the big screen in your normal browser
  (`--no-open` turns that off).
- Couch controls on the big screen: **S** start, **Space** pause, **N** (or a
  presenter clicker's next button) skip to the next phase, **R** rematch,
  **F** full screen, **M** sound, **H** hide the host panel. The mouse pointer
  and host panel disappear by themselves after a few seconds.
- **TV as a second screen:** if the TV is set up as an extra display (not
  mirrored), `--tv` opens the game straight onto it. In Chrome or Edge the big
  screen also notices when a TV is plugged in and offers "Show the game on it"
  (or press **T**).
- Every page is checked on iPhone (portrait and sideways), iPad mini, iPad,
  iPad Pro, laptops, and 1080p and 4K TVs.

### Host controls (on this computer's big screen)

- **Settings** in the lobby: 3–8 rounds, action timer (45–120 s), vote timer
  (30–90 s), and the mature-rumors switch.
- **Remove** a player from the lobby with the × on their face.
- **Pause / Resume** the clock mid-round, open voting or tally votes early,
  or end the game.
- After a game: **Rematch, same players** keeps everyone and their
  characters, or **New lobby, new players** starts over.
- **Full screen** button for a TV.

After each vote, every screen announces the round's **Snake** and **Saint**,
and the standings show how each player's Reputation moved last round.

### While you wait

The phone lobby offers a guided **practice round** (you press the real
buttons: spread, investigate, vote, call the source, with a coach explaining
each step) and three **minigames**. Each phone can also pick a favourite
colour, which restyles the whole game in one of four Nigerian cloths.

### Tests

    python -m unittest discover -s tests -t .

### Practising with bots

You don't need a crowd to test. Start the server, open `/display` on this
computer (it's the host), then in a second terminal run:

    python bots.py 5

Five computer players take free characters and play on their own: they spread
and investigate rumors, vote, sometimes call the source, and react with emoji.
Add `--url https://….trycloudflare.com` for a game started with `--online`, or
`--host-start` to start the game automatically once the bots are in (works
when the bots run on the host computer). Ctrl+C
stops them. Players: 2 minimum, 30 maximum (one per character); 5 to 12 plays best.

### Keep the host laptop awake

On a Mac, `run.py` keeps the computer and its screen awake while the server
runs. If the laptop sleeps, the game freezes for every phone and the big screen
goes dark. Keep the lid open unless the laptop is plugged into power and the
projector: with the lid closed and no external screen, macOS sleeps anyway.
