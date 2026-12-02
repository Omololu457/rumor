// The shared big screen: lobby QR and roster, the live public board during
// rounds, and the reveal at the end. It only ever receives public info.
(() => {
  const byId = id => document.getElementById(id);
  const sound = window.ItanSound;
  let view = null;
  let lastSeq = null;
  let lastBeat = null;
  let revealing = false;

  const categories = {
    elite_coverup: "Elite cover-up", market_scandal: "Market scandal", sexual_assault: "Sexual assault",
    rich_kid: "Rich kid", drugs: "Drugs", reproductive_coercion: "Forced abortion",
    cult_violence: "Cult violence", pregnancy: "Pregnancy",
  };

  function esc(value) {
    const node = document.createElement("span");
    node.textContent = value ?? "";
    return node.innerHTML;
  }
  function face(player, size = "") {
    const initials = player.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("");
    return player.photo
      ? `<img class="avatar ${size}" src="${esc(player.photo)}" alt="">`
      : `<span class="avatar ${size}" aria-hidden="true">${esc(initials)}</span>`;
  }
  const signed = n => (n > 0 ? `+${n}` : `${n}`);

  // ---------- Sound toggle ----------

  const SOUND_KEY = "itan-screen-sound";
  const toggle = byId("sound-toggle");
  function remember(on) {
    try { localStorage.setItem(SOUND_KEY, on ? "on" : "off"); } catch { /* fine */ }
  }
  function wanted() {
    try { return localStorage.getItem(SOUND_KEY) === "on"; } catch { return false; }
  }
  function showSound() {
    toggle.textContent = sound.enabled ? "🔊 Sound on" : wanted() ? "🔈 Tap to resume sound" : "🔇 Sound off";
    toggle.setAttribute("aria-pressed", String(sound.enabled));
    toggle.classList.toggle("on", sound.enabled);
  }
  toggle.onclick = async event => {
    event.stopPropagation();
    if (sound.enabled) {
      sound.disable();
      remember(false);
    } else {
      await sound.enable();
      remember(true);
      sound.pop();
    }
    showSound();
  };
  // Browsers only allow audio after a tap, so a remembered "on" resumes on the first click.
  document.addEventListener("click", async () => {
    if (wanted() && !sound.enabled) {
      await sound.enable();
      showSound();
    }
  });
  // `run.py --tv` opens this page with ?tv=1 in a browser that may play sound
  // without a tap: default the sound on there, and try to resume it anywhere
  // it was left on.
  if (new URLSearchParams(location.search).has("tv") && localStorage.getItem(SOUND_KEY) === null) remember(true);
  if (wanted()) sound.enable().then(showSound).catch(() => {});
  showSound();

  // Keep the TV from going to sleep mid-game where supported.
  async function stayAwake() {
    try { await navigator.wakeLock?.request("screen"); } catch { /* not supported or not allowed */ }
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) stayAwake(); });
  stayAwake();

  // ---------- Overlays ----------

  const stage = document.createElement("div");
  stage.className = "stage tv-stage";
  document.body.append(stage);

  function splash(kicker, title, detail, ms = 2400) {
    const node = document.createElement("div");
    node.className = "splash tv-splash";
    node.style.animationDuration = `${ms}ms`;
    node.innerHTML = `<p>${esc(kicker)}</p><strong style="animation-duration:${ms}ms">${esc(title)}</strong>${detail ? `<span>${esc(detail)}</span>` : ""}`;
    document.body.append(node);
    setTimeout(() => node.remove(), ms);
  }

  function breaking(event) {
    const headline = {
      Yellow: "It’s gone public", Red: "The whole campus is talking",
      Debunked: "Exposed as a lie", Sourced: "Source caught",
      Snake: "The table has spoken", Saint: "Clean hands",
    }[event.kind] || "Fresh gist";
    const kicker = { Debunked: "Cleared", Sourced: "Receipts", Snake: "Vote result", Saint: "Vote result" }[event.kind] || "Breaking gist";
    const node = document.createElement("article");
    node.className = `gist gist-${event.kind.toLowerCase()}`;
    node.innerHTML = `
      <p class="gist-kicker"><span class="gist-dot" aria-hidden="true"></span>${kicker} · ${esc(event.kind)}</p>
      <strong>${esc(headline)}</strong>
      <p>${esc(event.text)}</p>`;
    stage.append(node);
    while (stage.children.length > 2) stage.firstElementChild.remove();
    setTimeout(() => node.classList.add("leaving"), 8500);
    setTimeout(() => node.remove(), 9000);
    sound.sting(event.kind);
  }

  function floatReaction({ emoji, name }) {
    const node = document.createElement("div");
    node.className = "float-reaction tv-float";
    node.style.left = `${6 + Math.random() * 84}%`;
    node.style.setProperty("--drift", `${Math.round(Math.random() * 120 - 60)}px`);
    node.innerHTML = `<span>${esc(emoji)}</span><small>${esc(name.split(" ")[0])}</small>`;
    document.body.append(node);
    setTimeout(() => node.remove(), 2600);
    sound.pop();
  }

  // ---------- Rendering ----------

  const motion = window.Cards3D || { flipIn() {}, deal() {} };
  const boardTiers = new Map(); // public rumor id -> tier last shown
  let boardSignature = "";
  let overSignature = "";

  function renderLobby() {
    const faces = byId("tv-faces");
    byId("tv-count").textContent = `${view.players.length} joined`;
    byId("tv-roster-empty").hidden = view.players.length > 0;
    const known = new Set([...faces.children].map(li => li.dataset.id));
    faces.innerHTML = view.players.map(player => `
      <li data-id="${player.id}" class="${known.has(player.id) ? "" : "arrived"}">
        ${view.you_are_host ? `<button type="button" class="tv-kick" data-kick="${esc(player.id)}" data-name="${esc(player.name)}" aria-label="Remove ${esc(player.name)}">×</button>` : ""}
        ${face(player, "large")}
        <strong>${esc(player.name.split(" ")[0])}</strong>
      </li>`).join("");
    motion.deal(faces.querySelectorAll("li.arrived"), { gap: 120, lift: 30 });
  }

  function renderGame() {
    const voting = view.phase === "vote";
    byId("tv-label").textContent = `Round ${view.round_number} of ${view.total_rounds} · ${voting ? "Voting" : "Action phase"}`;
    byId("tv-title").textContent = voting ? "Who’s the snake?" : view.round_number === view.total_rounds ? "Last round" : "Spill or dig";
    const event = byId("tv-event");
    event.hidden = !view.round_event;
    if (view.round_event) event.innerHTML = `<strong>${esc(view.round_event.name)}</strong> ${esc(view.round_event.text)}`;

    const t = view.time_remaining ?? 0;
    byId("tv-timer").textContent = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
    byId("tv-progress").max = view.phase_duration || 1;
    byId("tv-progress").value = t;
    byId("tv-clock").classList.toggle("urgent", t <= 15);
    byId("tv-clock").classList.toggle("final", t <= 5);

    const locked = view.players.filter(player => player.locked_in).length;
    const waiting = view.players.filter(player => !player.locked_in).map(player => player.name.split(" ")[0]);
    byId("tv-status").textContent = view.paused ? "Paused by the host"
      : voting ? `${view.ballots_cast} of ${view.players.length} ballots in` : `${locked} of ${view.players.length} moves made`;
    byId("tv-clock").classList.toggle("paused", Boolean(view.paused));
    byId("tv-locked").textContent = waiting.length && waiting.length <= 3 ? `Waiting on ${waiting.join(", ")}` : "";

    byId("tv-whispers").textContent = view.whispers
      ? `${view.whispers} more ${view.whispers === 1 ? "rumor is" : "rumors are"} still being whispered`
      : "";
    // Only rebuild the board when it changes, so cards don't replay every tick.
    const signature = JSON.stringify(view.public_rumors);
    if (signature !== boardSignature) {
      boardSignature = signature;
      byId("tv-rumors").innerHTML = view.public_rumors.length
      ? `<ul class="tv-rumor-list">${view.public_rumors.map(rumor => `
          <li class="tv-rumor tier-${rumor.tier.toLowerCase()}" data-rumor="${esc(rumor.id)}">
            <div class="rumor-meta"><span class="category">${esc(categories[rumor.category] || rumor.category.replace(/_/g, " "))}</span>
            <span class="pill tier ${rumor.tier.toLowerCase()}">${esc(rumor.tier)} · ${rumor.popularity} heard</span></div>
            <p>${esc(rumor.text)}</p>
          </li>`).join("")}</ul>`
      : `<div class="tv-empty"><span aria-hidden="true">🤫</span><p>Nothing has gone public yet.</p><p class="muted">Everyone’s still whispering. A rumor appears here once 3 people have heard it.</p></div>`;
      const fresh = [];
      for (const rumor of view.public_rumors) {
        const card = byId("tv-rumors").querySelector(`[data-rumor="${CSS.escape(rumor.id)}"]`);
        const before = boardTiers.get(rumor.id);
        if (before === undefined) fresh.push(card);
        else if (before !== rumor.tier) motion.flipIn(card, { axis: "X", duration: 900, lift: 40 });
        boardTiers.set(rumor.id, rumor.tier);
      }
      motion.deal(fresh, { gap: 160, duration: 900, lift: 40 });
    }

    const standings = [...view.players].sort((a, b) => b.reputation - a.reputation);
    byId("tv-standings").innerHTML = standings.map((player, i) => `
      <li class="${player.locked_in ? "locked" : ""}">
        <span class="tv-rank">${i + 1}</span>
        ${face(player)}
        <strong>${esc(player.name)}</strong>
        <span class="tv-check" title="${voting ? "Voted" : "Moved"}" aria-label="${player.locked_in ? "Locked in" : "Still deciding"}">${player.locked_in ? "✓" : "…"}</span>
        <span class="tv-rep ${player.reputation > 0 ? "up" : player.reputation < 0 ? "down" : ""}">${signed(player.reputation)}${player.last_change ? `<small class="tv-delta ${player.last_change > 0 ? "up" : "down"}" title="Change last round">${player.last_change > 0 ? "▲" : "▼"}${Math.abs(player.last_change)}</small>` : ""}</span>
      </li>`).join("");
  }

  function renderOver() {
    const results = view.final_results || [];
    const byId_ = Object.fromEntries(view.players.map(player => [player.id, player]));
    let previous;
    let rank;
    const rows = results.map((result, index) => {
      if (result.reputation !== previous) rank = index + 1;
      previous = result.reputation;
      const player = byId_[result.player_id] || { name: result.name };
      return `
        <li class="result-row${rank === 1 ? " first" : ""}">
          <span class="result-rank">${rank}</span>
          <div class="person">${face(player)}<div>
            <strong>${esc(result.name)}</strong>
            <p class="muted">Snake ${result.snake_score} · Honesty ${result.honesty_score}${result.objective_completed ? " · Objective complete" : ""}</p>
          </div></div>
          <strong class="result-score">${result.reputation}</strong>
        </li>`;
    }).join("");
    const awards = (view.awards || []).map(award => `
      <li class="award"><span class="award-emoji" aria-hidden="true">${esc(award.emoji)}</span>
      <div><p class="award-title">${esc(award.title)}</p><strong>${esc(award.name)}</strong><p class="muted">${esc(award.blurb)}</p></div></li>`).join("");
    const truth = { True: "True", "Semi-True": "Partly true", False: "False" };
    const trail = (view.rumor_reveal || []).slice(0, 6).map(rumor => `
      <li>
        <p class="rumor-meta"><span class="pill truth ${rumor.truth_status.toLowerCase()}">${truth[rumor.truth_status] || esc(rumor.truth_status)}</span></p>
        <p class="rumor-text">${esc(rumor.text)}</p>
        <p class="muted">${rumor.origin ? `Started with <strong>${esc(rumor.origin)}</strong>. ` : ""}${rumor.trail.map(step => `${esc(step.from)} → ${esc(step.to)}`).join(", ")}</p>
      </li>`).join("");
    const signature = JSON.stringify([results, view.awards, view.rumor_reveal]);
    if (signature === overSignature) return;
    overSignature = signature;
    byId("tv-results").innerHTML = `
      <div class="tv-over-grid">
        <section class="panel"><div class="panel-heading"><h2>Final standings</h2></div><ol class="results">${rows}</ol></section>
        ${awards ? `<section class="panel awards"><div class="panel-heading"><h2>Campus awards</h2></div><ul class="award-list">${awards}</ul></section>` : ""}
      </div>
      ${trail ? `<section class="panel reveal"><div class="panel-heading"><h2>The paper trail</h2><span class="muted">Who started what</span></div><ul class="reveal-list tv-trail">${trail}</ul></section>` : ""}`;
    const root = byId("tv-results");
    const ranked = [...root.querySelectorAll(".result-row")].reverse();
    motion.deal(ranked, { axis: "X", gap: 260, duration: 900, lift: 40 });
    motion.deal(root.querySelectorAll(".award"), { gap: 200, start: ranked.length * 260 + 200, duration: 900 });
    motion.deal(root.querySelectorAll(".reveal-list li"), { gap: 220, start: ranked.length * 260 + 1200, duration: 900 });
  }

  function renderTicker() {
    const ticker = byId("tv-ticker");
    const events = [...view.rumor_feed].reverse().slice(0, 6);
    ticker.hidden = view.phase === "lobby" || !events.length;
    const items = events.map(event => `<span><b class="feed-${esc(event.kind.toLowerCase())}">${esc(event.kind)}</b>${esc(event.text)}</span>`).join("");
    const signature = JSON.stringify(events.map(event => event.seq));
    if (ticker.dataset.signature === signature) return;
    ticker.dataset.signature = signature;
    ticker.innerHTML = `<div class="tv-ticker-label">Gist</div><div class="tv-ticker-track"><div class="tv-ticker-run">${items}${items}</div></div>`;
  }

  // ---------- Updates and suspense cues ----------

  function cues(previous, next) {
    const seqs = next.rumor_feed.map(event => event.seq || 0);
    const newest = Math.max(0, ...seqs);
    const fresh = lastSeq === null ? [] : next.rumor_feed.filter(event => (event.seq || 0) > lastSeq);
    lastSeq = newest;
    // The vote verdict gets its own full-screen moment instead of a corner card.
    const verdicts = fresh.filter(event => event.kind === "Snake" || event.kind === "Saint");
    fresh.filter(event => !verdicts.includes(event)).forEach(breaking);
    let roundDelay = 0;
    if (verdicts.length) {
      const who = kind => verdicts.find(event => event.kind === kind)?.text.replace(/^[^:]+:\s*/, "").replace(/, with .*$/, "");
      const snakeName = who("Snake");
      const saintName = who("Saint");
      sound.sting(snakeName ? "Snake" : "Saint");
      splash("The table has spoken", snakeName ? `Snake: ${snakeName}` : `Saint: ${saintName}`,
        snakeName && saintName ? `Saint: ${saintName}` : null, 3600);
      roundDelay = 3700;
    }

    const phaseChanged = previous && (previous.phase !== next.phase || previous.round_number !== next.round_number);
    if (phaseChanged && next.phase === "action") {
      setTimeout(() => {
        sound.roundStart();
        const kicker = `Round ${next.round_number} of ${next.total_rounds}`;
        splash(next.round_event ? `${kicker} · ${next.round_event.name}` : kicker,
          next.round_number === next.total_rounds ? "Last round. Make it count." : "Spill or dig.",
          next.round_event?.text, next.round_event ? 4200 : 2400);
      }, roundDelay);
    }
    if (phaseChanged && next.phase === "vote") {
      sound.voteStart();
      splash(`Round ${next.round_number} · Vote`, "Who’s the snake?", "Hand out your Snake and Honesty points on your phone.");
    }
    if (phaseChanged && next.phase === "gameover") {
      revealing = true;
      sound.drumroll(2.8);
      splash("The votes are in", "And the winner is…", null, 3000);
      const winner = next.final_results?.[0];
      setTimeout(() => {
        revealing = false;
        render();
        if (winner) splash("Winner", winner.name, `${winner.reputation} Reputation`, 3200);
      }, 3000);
    }

    // Heartbeat in the last 15 seconds of each timed phase.
    const t = next.time_remaining;
    if (!next.paused && (next.phase === "action" || next.phase === "vote") && t != null && t <= 15 && t > 0 && t !== lastBeat) {
      sound.heartbeat(1 - t / 15);
    }
    lastBeat = t;
  }

  // ---------- Host controls (this computer only) ----------

  let socket = null;
  let errorTimer;
  const hostPanel = byId("tv-host");

  function sendHost(type, extra = {}) {
    if (!view || socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ ...extra, type, phase: view.phase, round: view.round_number }));
  }
  function hostError(text) {
    const node = byId("host-error");
    node.textContent = text;
    node.hidden = false;
    clearTimeout(errorTimer);
    errorTimer = setTimeout(() => { node.hidden = true; }, 5000);
  }

  byId("host-start").onclick = () => sendHost("host_start");
  byId("host-mature").onchange = event => sendHost("host_set_mature", { enabled: event.target.checked });
  byId("host-clear").onclick = () => {
    if (confirm("Clear the lobby? Everyone is removed and picks a character again.")) sendHost("host_reset");
  };
  byId("host-advance").onclick = () => sendHost("host_end_round");
  byId("host-end").onclick = () => {
    if (confirm("End the game now? Final scores and secret objectives are revealed.")) sendHost("host_end_game");
  };
  byId("host-new").onclick = () => {
    if (confirm("Open a new lobby? Everyone leaves and picks a character again. Uploaded photos are deleted.")) sendHost("host_reset");
  };
  byId("host-rematch").onclick = () => sendHost("host_rematch");
  byId("host-pause").onclick = () => sendHost("host_pause", { paused: !view.paused });
  byId("tv-faces").addEventListener("click", event => {
    const button = event.target.closest("[data-kick]");
    if (button && confirm(`Remove ${button.dataset.name} from the lobby?`)) sendHost("host_kick", { player_id: button.dataset.kick });
  });
  const LABELS = { total_rounds: n => `${n} rounds`, action_seconds: n => `${n} s`, vote_seconds: n => `${n} s` };
  document.querySelectorAll("[data-setting]").forEach(select => {
    select.onchange = () => sendHost("host_settings", { settings: { [select.dataset.setting]: Number(select.value) } });
  });
  function renderSettings() {
    document.querySelectorAll("[data-setting]").forEach(select => {
      const key = select.dataset.setting;
      const choices = view.setting_choices?.[key] || [];
      const signature = choices.join(",");
      if (select.dataset.choices !== signature) {
        select.dataset.choices = signature;
        select.innerHTML = choices.map(n => `<option value="${n}">${LABELS[key](n)}</option>`).join("");
      }
      if (document.activeElement !== select) select.value = String(view.settings?.[key]);
    });
  }

  // Full screen for the TV: hides the browser's bars.
  const fullscreen = byId("fullscreen-toggle");
  fullscreen.hidden = !document.documentElement.requestFullscreen;
  fullscreen.onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (screen.isExtended) moveToTv();
    else document.documentElement.requestFullscreen().catch(() => {});
  };
  document.addEventListener("fullscreenchange", () => {
    fullscreen.textContent = document.fullscreenElement ? "Exit full screen" : "Full screen";
    showMovePrompt();
  });

  // ---------- Plugged into a TV: offer to put the game on it ----------
  // Chrome and Edge report a second screen (screen.isExtended) and can open
  // full screen straight onto it. With mirroring there is only one screen, so
  // nothing to do: the TV already shows this page.
  const movePrompt = document.createElement("div");
  movePrompt.className = "tv-move";
  movePrompt.hidden = true;
  movePrompt.setAttribute("role", "status");
  movePrompt.innerHTML = `<span>📺 A TV or second screen is connected.</span>
    <button type="button" class="primary" id="tv-move-go">Show the game on it</button>
    <button type="button" class="secondary" id="tv-move-no" aria-label="Not now">Not now</button>`;
  document.body.append(movePrompt);
  let moveDismissed = false;

  function externalScreen(details) {
    const others = details.screens.filter(s => s !== details.currentScreen);
    return others.find(s => !s.isInternal) || others.find(s => !s.isPrimary) || others[0] || null;
  }
  async function moveToTv() {
    movePrompt.hidden = true;
    try {
      const details = await window.getScreenDetails();
      const tv = externalScreen(details);
      await document.documentElement.requestFullscreen(tv ? { screen: tv } : undefined);
    } catch {
      // Permission refused or not supported: plain full screen where we are.
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }
  function showMovePrompt() {
    movePrompt.hidden = !(screen.isExtended && "getScreenDetails" in window && !document.fullscreenElement && !moveDismissed);
  }
  byId("tv-move-go").onclick = moveToTv;
  byId("tv-move-no").onclick = () => { moveDismissed = true; showMovePrompt(); };
  // Fires when a TV is plugged in or unplugged.
  screen.addEventListener?.("change", () => { moveDismissed = false; showMovePrompt(); });
  showMovePrompt();

  // ---------- Couch controls: keyboard (and presenter clicker) shortcuts ----------

  let hostHidden = false;
  function hostKeysHint() {
    const keys = view?.phase === "lobby"
      ? [["S", "start"], ["F", "full screen"], ["M", "sound"], ["H", "hide"]]
      : view?.phase === "gameover"
        ? [["R", "rematch"], ["F", "full screen"], ["M", "sound"], ["H", "hide"]]
        : [["Space", "pause"], ["N", "next phase"], ["F", "full screen"], ["M", "sound"], ["H", "hide"]];
    byId("host-keys").innerHTML = "Keys: " + keys.map(([key, what]) => `<kbd>${key}</kbd> ${what}`).join(" · ");
  }
  document.addEventListener("keydown", event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.target.closest("input, select, textarea")) return;
    if (event.target.closest("button") && (event.key === " " || event.key === "Enter")) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    if (key === "f" || key === "t") { fullscreen.click(); return; }
    if (key === "m") { toggle.click(); return; }
    if (!view?.you_are_host) return;
    const playing = view.phase === "action" || view.phase === "vote";
    if (key === "h") {
      hostHidden = !hostHidden;
      renderHost();
    } else if ((key === "s" || key === "Enter") && view.phase === "lobby" && view.players.length >= 2) {
      sendHost("host_start");
    } else if ((key === " " || key === "p") && playing) {
      event.preventDefault();
      sendHost("host_pause", { paused: !view.paused });
    } else if ((key === "n" || key === "ArrowRight" || key === "PageDown") && playing) {
      // Presenter clickers send PageDown / ArrowRight for "next slide".
      event.preventDefault();
      sendHost("host_end_round");
    } else if (key === "r" && view.phase === "gameover") {
      sendHost("host_rematch");
    } else if (key === "e" && playing) {
      byId("host-end").click();
    } else {
      return;
    }
    wake();
  });

  // Hide the pointer and tuck the host panel away when nobody is touching
  // the computer, so the TV shows only the game.
  let idleTimer;
  function wake() {
    document.documentElement.classList.remove("idle");
    hostPanel.classList.remove("tucked");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      document.documentElement.classList.add("idle");
      if (view && view.phase !== "lobby" && !hostPanel.contains(document.activeElement)) hostPanel.classList.add("tucked");
    }, 4000);
  }
  ["mousemove", "pointerdown", "keydown", "wheel"].forEach(type => document.addEventListener(type, wake, { passive: true }));
  wake();

  function reserveHostSpace() {
    // Keep the lobby's faces out from under the host panel.
    const width = hostPanel.hidden || view?.phase !== "lobby" ? 0 : hostPanel.offsetWidth + 24;
    document.documentElement.style.setProperty("--host-space", `${width}px`);
  }
  addEventListener("resize", () => reserveHostSpace());

  function renderHost() {
    hostPanel.hidden = !view.you_are_host || hostHidden;
    requestAnimationFrame(reserveHostSpace);
    if (hostPanel.hidden) return;
    hostKeysHint();
    const playing = view.phase === "action" || view.phase === "vote";
    hostPanel.classList.toggle("in-play", playing);
    byId("tv-host-lobby").hidden = view.phase !== "lobby";
    byId("tv-host-settings").hidden = view.phase !== "lobby";
    if (view.phase === "lobby") renderSettings();
    byId("host-pause").textContent = view.paused ? "Resume" : "Pause";
    byId("host-pause").classList.toggle("primary", Boolean(view.paused));
    byId("host-pause").classList.toggle("secondary", !view.paused);
    byId("tv-host-game").hidden = !playing;
    byId("tv-host-over").hidden = view.phase !== "gameover";
    const start = byId("host-start");
    start.disabled = view.players.length < 2;
    start.textContent = view.players.length < 2 ? "Need 2 players to start" : `Start the game · ${view.players.length} players`;
    byId("host-mature").checked = Boolean(view.mature_rumors);
    byId("host-advance").textContent = view.phase === "action" ? "Open voting early" : "Tally votes early";
  }

  function render() {
    renderHost();
    document.body.className = `tv phase-${view.phase}`;
    byId("tv-lobby").hidden = view.phase !== "lobby";
    byId("tv-game").hidden = !(view.phase === "action" || view.phase === "vote");
    byId("tv-over").hidden = view.phase !== "gameover" || revealing;
    if (view.phase === "lobby") renderLobby();
    if (view.phase === "action" || view.phase === "vote") renderGame();
    if (view.phase === "gameover" && !revealing) renderOver();
    renderTicker();
  }

  function connect() {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(`${protocol}//${location.host}/ws/screen`);
    socket.onmessage = message => {
      const data = JSON.parse(message.data);
      if (data.error) {
        hostError(data.error);
        return;
      }
      if (data.reaction) {
        floatReaction(data.reaction);
        return;
      }
      if (!data.screen) return;
      const previous = view;
      view = data;
      cues(previous, view);
      render();
    };
    socket.onclose = () => setTimeout(connect, 1500);
  }
  connect();
})();
