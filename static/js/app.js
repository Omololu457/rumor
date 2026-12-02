(() => {
  const byId = id => document.getElementById(id);
  const clock = byId("timer-block");
  const progress = byId("timer-progress");
  const connection = byId("connection-status");
  const message = byId("game-message");
  const main = byId("main-block");
  const character = byId("character-block");
  const host = byId("host-block");
  const players = byId("players-block");
  const feed = byId("rumor-feed");
  const guide = byId("guide");
  const confirmation = byId("confirm-command");
  const sectionViews = new Map();
  const rumorViews = new WeakMap();
  let socket;
  let state;
  let pending;
  let pendingTimer;
  let confirmedCommand;
  let confirmedData = {};
  let ballot = {};
  const recipients = new Map();

  const phases = {
    lobby: ["Lobby", "Waiting for players", "The first player to join is the host. Two players are enough to start."],
    action: ["Action phase", "Make your move", "Pass on a rumor you've heard, or investigate one you can see."],
    vote: ["Voting phase", "Rate the table", "Hand out every Snake and Honesty point. Snake costs Reputation; Honesty earns it."],
    gameover: ["Game over", "Final standings", "The table is ranked by Reputation, including secret-objective bonuses."],
  };

  const categories = {
    elite_coverup: "Elite cover-up",
    market_scandal: "Market scandal",
    sexual_assault: "Sexual assault",
    reproductive_coercion: "Forced abortion",
    cult_violence: "Cult violence",
    pregnancy: "Pregnancy",
    rich_kid: "Rich kid",
    drugs: "Drugs",
  };

  function esc(value) {
    const node = document.createElement("span");
    node.textContent = value ?? "";
    return node.innerHTML;
  }

  function avatar(player, size = "") {
    const initials = player.name.trim().split(/\s+/).slice(0, 2).map(word => word[0]).join("");
    return player.photo
      ? `<button type="button" class="avatar-button" data-photo="${esc(player.photo)}" data-name="${esc(player.name)}" aria-label="View ${esc(player.name)}’s photo"><img class="avatar ${size}" src="${esc(player.photo)}" alt=""></button>`
      : `<span class="avatar ${size}" aria-hidden="true">${esc(initials)}</span>`;
  }

  function showMessage(text, error = false) {
    message.textContent = text || "";
    message.hidden = !text;
    message.classList.toggle("error", error);
  }

  function updateCommandButtons() {
    const connected = socket?.readyState === WebSocket.OPEN;
    document.querySelectorAll("[data-command]").forEach(button => {
      button.disabled = !connected || Boolean(pending) || button.dataset.available === "false";
    });
  }

  function clearPending() {
    clearTimeout(pendingTimer);
    pending = undefined;
    main.removeAttribute("aria-busy");
    updateCommandButtons();
  }

  function send(type, data = {}) {
    if (!state || socket?.readyState !== WebSocket.OPEN) {
      showMessage("The connection is down. Wait for it to reconnect, then try again.", true);
      return;
    }
    if (pending) return;
    pending = type;
    main.setAttribute("aria-busy", "true");
    updateCommandButtons();
    showMessage("Sending…");
    pendingTimer = setTimeout(() => {
      clearPending();
      showMessage("No confirmation yet. Check the current phase and try again if your move is still available.", true);
    }, 7000);
    socket.send(JSON.stringify({ ...data, type, phase: state.phase, round: state.round_number }));
  }

  function confirmCommand(type, title, description, data = {}, label = title) {
    confirmedCommand = type;
    confirmedData = data;
    confirmation.returnValue = "";
    byId("confirm-title").textContent = title;
    byId("confirm-description").textContent = description;
    byId("confirm-button").textContent = label;
    confirmation.showModal();
  }

  confirmation.addEventListener("close", () => {
    if (confirmation.returnValue === "confirm") send(confirmedCommand, confirmedData);
    confirmedCommand = undefined;
    confirmedData = {};
  });

  function connect() {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(`${protocol}//${location.host}/ws`);
    socket.onmessage = event => {
      const update = JSON.parse(event.data);
      connection.hidden = true;
      if (update.reaction) {
        floatReaction(update.reaction);
        return;
      }
      if (update.error) {
        clearPending();
        showMessage(update.error, true);
        return;
      }
      render(update);
    };
    socket.onclose = event => {
      if (event.code === 4001) {
        location.replace("/");
        return;
      }
      clearPending();
      connection.textContent = "Connection lost. Reconnecting…";
      connection.hidden = false;
      setTimeout(connect, 1500);
    };
  }

  // ---------- Drama: phase splash and "breaking gist" alerts ----------

  const stage = document.createElement("div");
  stage.className = "stage";
  stage.setAttribute("aria-live", "polite");
  document.body.append(stage);
  let lastSeq = null;
  const motion = window.Cards3D || { flipIn() {}, deal() {}, fly() {}, inspect() {}, slam() {} };
  const seenRumors = new Map(); // rumor id -> tier, so new and escalating cards get animated
  const seenPlayers = new Set();
  let characterDealt = false;
  let resultsDealt = false;

  function buzz(pattern) {
    try { navigator.vibrate?.(pattern); } catch { /* not supported */ }
  }

  function splash(kicker, title, detail) {
    const node = document.createElement("div");
    node.className = `splash${detail ? " long" : ""}`;
    node.innerHTML = `<p>${esc(kicker)}</p><strong>${esc(title)}</strong>${detail ? `<span>${esc(detail)}</span>` : ""}`;
    document.body.append(node);
    setTimeout(() => node.remove(), detail ? 3400 : 1900);
  }

  // ---------- Live reactions ----------

  const reactionBar = document.createElement("div");
  reactionBar.className = "reactions";
  reactionBar.setAttribute("role", "group");
  reactionBar.setAttribute("aria-label", "Send a reaction to the table");
  reactionBar.innerHTML = ["😱", "🫢", "🐍", "💀", "😂", "🔥", "🙏🏾", "👀"]
    .map(emoji => `<button type="button" data-emoji="${emoji}" aria-label="React ${emoji}">${emoji}</button>`).join("");
  reactionBar.hidden = true;
  document.body.append(reactionBar);
  reactionBar.addEventListener("click", event => {
    const button = event.target.closest("[data-emoji]");
    if (!button || socket?.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: "react", emoji: button.dataset.emoji }));
    button.classList.remove("sent");
    void button.offsetWidth;
    button.classList.add("sent");
  });

  function floatReaction({ emoji, name }) {
    const node = document.createElement("div");
    node.className = "float-reaction";
    node.style.left = `${8 + Math.random() * 78}%`;
    node.style.setProperty("--drift", `${Math.round(Math.random() * 80 - 40)}px`);
    node.innerHTML = `<span>${esc(emoji)}</span><small>${esc(name.split(" ")[0])}</small>`;
    document.body.append(node);
    setTimeout(() => node.remove(), 2600);
  }

  function breaking(event, aboutMe) {
    const headline = {
      Yellow: aboutMe ? "It’s out. Everyone knows." : "It’s gone public",
      Red: aboutMe ? "Your name is everywhere" : "The whole campus is talking",
      Debunked: "Exposed as a lie",
      Sourced: aboutMe ? "You got caught" : "Source caught",
    }[event.kind] || "Fresh gist";
    const node = document.createElement("article");
    node.className = `gist gist-${event.kind.toLowerCase()}${aboutMe ? " about-me" : ""}`;
    node.innerHTML = `
      <p class="gist-kicker"><span class="gist-dot" aria-hidden="true"></span>${event.kind === "Debunked" ? "Cleared" : event.kind === "Sourced" ? "Receipts" : "Breaking gist"} · ${esc(event.kind)}</p>
      <strong>${esc(headline)}</strong>
      <p>${esc(event.text)}</p>`;
    node.onclick = () => node.remove();
    stage.append(node);
    while (stage.children.length > 2) stage.firstElementChild.remove();
    setTimeout(() => node.classList.add("leaving"), 6500);
    setTimeout(() => node.remove(), 7000);
    buzz(aboutMe ? [120, 60, 120, 60, 240] : event.kind === "Red" ? [90, 50, 90] : 60);
  }

  function announce(previous, current, phaseChanged) {
    const newestSeq = Math.max(0, ...current.rumor_feed.map(event => event.seq || 0));
    if (lastSeq !== null) {
      const myId = current.players.find(player => player.is_you)?.id;
      current.rumor_feed
        .filter(event => (event.seq || 0) > lastSeq)
        .forEach(event => breaking(event, (event.about_ids || []).includes(myId)));
    }
    lastSeq = newestSeq;
    if (!previous || !phaseChanged) return;
    if (current.phase === "action") {
      const kicker = `Round ${current.round_number} of ${current.total_rounds}`;
      splash(current.round_event ? `${kicker} · ${current.round_event.name}` : kicker,
        current.round_number === current.total_rounds ? "Last round. Make it count." : "Spill or dig.",
        current.round_event?.text);
    }
    if (current.phase === "vote") splash(`Round ${current.round_number} · Vote`, "Who’s the snake?");
    if (current.phase === "gameover") splash("Game over", "The receipts are out.");
    if (current.phase !== "lobby") buzz(40);
  }

  function updateSection(section, data, renderSection) {
    const signature = JSON.stringify(data);
    if (signature === sectionViews.get(section)) return;
    sectionViews.set(section, signature);
    renderSection();
  }

  function render(update) {
    const phaseChanged = !state || update.phase !== state.phase || update.round_number !== state.round_number;
    if (phaseChanged) {
      if (update.phase !== "gameover") resultsDealt = false;
      ballot = {};
      recipients.clear();
    }
    const confirmed = pending && (phaseChanged || (pending === "action" && update.i_have_acted) || (pending === "vote" && update.i_have_voted) || (pending === "accuse" && update.i_have_accused));
    if (confirmed) {
      clearPending();
    }
    if (confirmed || phaseChanged || update.my_action_note !== state.my_action_note) showMessage(update.my_action_note);
    const previous = state;
    state = update;

    document.body.className = `phase-${state.phase}`;
    reactionBar.hidden = state.phase === "lobby";
    announce(previous, state, phaseChanged);
    const [label, title, description] = phases[state.phase];
    byId("phase-label").textContent = state.phase === "lobby" || state.phase === "gameover"
      ? label : `Round ${state.round_number} of ${state.total_rounds} · ${label}`;
    byId("phase-title").textContent = title;
    byId("phase-description").textContent = description;
    const eventChip = byId("campus-event");
    eventChip.hidden = !state.round_event;
    if (state.round_event) eventChip.innerHTML = `<strong>${esc(state.round_event.name)}</strong> ${esc(state.round_event.text)}`;
    clock.hidden = state.time_remaining == null;
    if (!clock.hidden) {
      const minutes = Math.floor(state.time_remaining / 60);
      const seconds = String(state.time_remaining % 60).padStart(2, "0");
      byId("timer").textContent = `${minutes}:${seconds}`;
      progress.max = state.phase_duration || 1;
      progress.value = state.time_remaining;
      clock.classList.toggle("urgent", state.time_remaining <= 10);
    }

    const active = document.activeElement;
    const focusId = active?.id;
    const me = state.players.find(player => player.is_you);
    updateSection("character", [me, state.my_objective, state.my_character, state.phase], renderCharacter);
    updateSection("host", [state.you_are_host, state.phase, state.phase === "lobby" && state.players.length, state.mature_rumors], renderHost);
    if (state.phase === "lobby") updateSection("main", ["lobby", state.players.length], renderLobby);
    if (state.phase === "action") {
      updateSection("main", ["action", state.round_number, state.i_have_acted, state.investigation_chance, state.rumors], renderAction);
    }
    if (state.phase === "vote") {
      updateSection("main", ["vote", state.round_number, state.i_have_voted, state.i_have_accused,
        state.rumors.filter(rumor => rumor.accusable).map(rumor => rumor.id)], renderVote);
      byId("ballot-progress").textContent = `${state.ballots_cast} of ${state.players.length} ballots in`;
    }
    if (state.phase === "gameover") updateSection("main", ["gameover", state.final_results, state.rumor_reveal, state.awards], renderResults);
    updateSection("players", [state.players, state.phase === "lobby"], renderPlayers);
    updateSection("feed", state.rumor_feed, renderFeed);
    updateCommandButtons();
    if (!phaseChanged && focusId && !active.isConnected) byId(focusId)?.focus({ preventScroll: true });
  }

  function renderCharacter() {
    const me = state.players.find(player => player.is_you);
    if (!me) {
      character.replaceChildren();
      return;
    }
    const card = state.my_character;
    const wasOpen = character.querySelector("details")?.open;
    character.innerHTML = `
      <section class="panel identity">
        <div class="person">
          ${avatar(me, "large")}
          <div>
            <h2>${esc(me.name)}</h2>
            <p class="muted">${esc(me.descriptor)}${me.is_host ? " · Host" : ""}</p>
          </div>
        </div>
        <div class="stats">
          <div><strong>${me.reputation}</strong><span>Reputation</span></div>
          <div><strong>${me.influence}</strong><span>Influence</span></div>
        </div>
        ${state.my_objective && state.phase !== "gameover" ? `
          <div class="objective">
            <strong>Secret objective · +4 Reputation</strong>
            <p>${esc(state.my_objective)}</p>
          </div>` : ""}
        ${card ? `
          <details class="private-card" ${wasOpen ? "open" : ""}>
            <summary>Private character card</summary>
            <p><strong>${esc(card.role)}</strong> · ${esc(card.year)}, age ${card.age}</p>
            ${card.ability ? `<p class="ability"><strong>Ability</strong><br>${esc(card.ability)}</p>` : ""}
            <p>${esc(card.bio)}</p>
            <p><strong>Roleplay motive</strong><br>${esc(card.motive)}</p>
            ${card.relationship ? `<p><strong>Hidden relationship</strong><br>${esc(card.relationship)}</p>` : ""}
          </details>` : ""}
      </section>`;
    if (!characterDealt) {
      characterDealt = true;
      motion.flipIn(character.querySelector(".identity"), { duration: 900 });
    }
  }

  function renderHost() {
    if (!state.you_are_host) {
      host.replaceChildren();
      return;
    }
    if (state.phase === "lobby") {
      host.innerHTML = `
        <section class="panel">
          <h2>Host controls</h2>
          <label class="toggle">
            <input type="checkbox" id="mature-toggle" data-command ${state.mature_rumors ? "checked" : ""}>
            <span>Include mature rumors <small class="muted">(assault, forced abortion, cult violence, death, murder, rehab)</small></span>
          </label>
          <button class="primary full" id="btn-start" data-command data-available="${state.players.length >= 2}">Start the game</button>
          <button class="secondary danger full" id="btn-clear-lobby" data-command>Clear the lobby</button>
        </section>`;
      byId("btn-clear-lobby").onclick = () => confirmCommand("host_reset", "Clear the lobby", "Everyone is removed, uploaded photos are deleted, and players pick characters again.");
      byId("btn-start").onclick = () => send("host_start");
      byId("mature-toggle").onchange = event => send("host_set_mature", { enabled: event.target.checked });
      return;
    }
    const wasOpen = host.querySelector("details")?.open;
    host.innerHTML = `
      <details class="panel host-panel" ${wasOpen || state.phase === "gameover" ? "open" : ""}>
        <summary>Host controls</summary>
        <div class="button-group">
          ${state.phase === "gameover" ? `
            <button class="primary full" id="btn-reset" data-command>Open a new lobby</button>` : `
            <button class="secondary full" id="btn-end-round" data-command>${state.phase === "action" ? "Open voting early" : "Tally votes early"}</button>
            <button class="secondary danger full" id="btn-end-game" data-command>End the game</button>`}
        </div>
      </details>`;
    const advance = byId("btn-end-round");
    if (advance) advance.onclick = () => send("host_end_round");
    const end = byId("btn-end-game");
    if (end) end.onclick = () => confirmCommand("host_end_game", "End the game", "Everyone’s secret objectives and final scores will be revealed.");
    const reset = byId("btn-reset");
    if (reset) reset.onclick = () => confirmCommand("host_reset", "Open a new lobby", "This clears the finished match and deletes uploaded photos. Everyone chooses a character again.");
  }

  function renderLobby() {
    const count = state.players.length;
    main.innerHTML = `
      <section class="panel lobby-panel">
        <div class="panel-heading"><h2>The table</h2><span class="pill">${count} joined</span></div>
        <p>${count < 2 ? "Invite one more player to start." : state.you_are_host ? "Start when everyone has joined." : "The host can start when everyone is ready."}</p>
        <a class="secondary button" href="/display" target="_blank" rel="noopener">Show join QR</a>
      </section>`;
  }

  function rumorSource(rumor) {
    if (rumor.about_you) return rumor.held_by_you ? "About you" : "About you · public";
    if (rumor.you_started_it) return "You heard it first";
    if (rumor.held_by_you) return "Passed to you";
    return "Public";
  }

  function renderRumor(rumor, expanded) {
    const category = categories[rumor.category] || rumor.category.replace(/_/g, " ");
    const eligible = new Set(rumor.spread_targets);
    const cardBody = `
          <span class="rumor-meta">
            <span class="category">${esc(category)}</span>
            <span class="pill tier ${rumor.tier.toLowerCase()}">${esc(rumor.tier)}</span>
          </span>
          <span class="rumor-text">${esc(rumor.text)}</span>
          ${rumor.your_intel ? `<span class="intel">You confirmed it: ${rumor.your_intel === "True" ? "true" : "partly true"}</span>` : ""}
          <span class="rumor-footer"><span>${rumor.popularity} reached · ${esc(rumorSource(rumor))}</span>${state.i_have_acted ? "" : '<span class="card-arrow"><span class="actions-open">Choose action</span><span class="actions-close">Close actions</span></span>'}</span>`;
    if (state.i_have_acted) return `<article class="rumor readonly${rumor.about_you ? " about-you" : ""}" data-rumor="${rumor.id}">${cardBody}</article>`;
    return `
      <details class="rumor${rumor.about_you ? " about-you" : ""}" data-rumor="${rumor.id}" ${expanded ? "open" : ""}>
        <summary id="rumor-${rumor.id}">
          ${cardBody}
        </summary>
        <div class="rumor-controls">
          <div class="spread-control">
            ${!rumor.held_by_you ? '<p class="muted">Everyone is talking about this one, but nobody told you directly, so you can’t pass it on.</p>' : eligible.size ? `
              <fieldset class="recipients">
                <legend>Pass to</legend>
                <div class="recipient-list">
                  ${state.players.filter(player => eligible.has(player.id)).map(player => `
                    <label class="recipient-option">
                      <input type="radio" id="recipient-${rumor.id}-${player.id}" name="recipient-${rumor.id}" value="${player.id}" ${recipients.get(rumor.id) === player.id ? "checked" : ""}>
                      <span>${esc(player.name)}</span>
                    </label>`).join("")}
                </div>
              </fieldset>
              <button class="primary full" id="spread-${rumor.id}" data-command data-action="spread">Spread · +${(state.my_character?.role === "Rumor Source" ? 3 : 2) + (state.round_event?.key === "owambe" ? 2 : 0)} Influence</button>
            ` : '<p class="muted">Everyone else has received this rumor.</p>'}
          </div>
          ${rumor.your_intel ? "" : `
          <button class="secondary full" id="investigate-${rumor.id}" data-command data-investigate aria-describedby="odds-${rumor.id}">Investigate this rumor</button>
          <p class="investigation-odds" id="odds-${rumor.id}">${state.investigation_chance}% chance to learn the truth. A false rumor gets exposed.</p>`}
        </div>
      </details>`;
  }

  function wireRumor(card) {
    if (card.tagName !== "DETAILS") return;
    const id = card.dataset.rumor;
    const spread = card.querySelector("[data-action=spread]");
    if (spread) {
      spread.dataset.available = Boolean(card.querySelector("input:checked"));
      card.querySelector(".recipients").onchange = event => {
        recipients.set(id, event.target.value);
        spread.dataset.available = true;
        updateCommandButtons();
      };
      spread.onclick = () => {
        const targetId = recipients.get(id);
        send("action", { action: "spread", rumor_id: id, target_id: targetId });
        if (pending !== "action") return;
        const target = state.players.find(player => player.id === targetId);
        const seat = players.querySelector(`[data-player="${CSS.escape(targetId || "")}"] .avatar`);
        motion.fly(card.querySelector("summary"), seat, {
          label: `<b>🤫 Gist</b><small>to ${esc(target?.name.split(" ")[0] || "them")}</small>`,
          tone: card.querySelector(".tier.red") ? "red" : card.querySelector(".tier.yellow") ? "yellow" : "",
        });
      };
    }
    const investigate = card.querySelector("[data-investigate]");
    if (investigate) investigate.onclick = () => {
      send("action", { action: "investigate", rumor_id: id });
      if (pending === "action") motion.inspect(card);
    };
    card.addEventListener("toggle", () => {
      if (!card.open || !card.isConnected) return;
      for (const other of card.parentElement.querySelectorAll("details[open]")) {
        if (other !== card) other.open = false;
      }
    });
  }

  function renderAction() {
    let list = main.querySelector(".rumor-list");
    if (!list || list.dataset.round !== String(state.round_number) || list.dataset.acted !== String(state.i_have_acted)) {
      const status = state.i_have_acted
        ? '<p class="notice">Move locked in. Voting opens when the timer ends or the host advances.</p>'
        : '<p class="board-tip">You only see rumors you’ve heard, plus any that went public at Yellow. Tap “Choose action” to spread or investigate.</p>';
      main.innerHTML = `
        <div class="panel-heading section-heading"><h2>Rumor board</h2><span class="muted" id="rumor-count"></span></div>
        ${status}
        <div class="rumor-list" data-round="${state.round_number}" data-acted="${state.i_have_acted}"></div>
        <p class="panel muted" id="empty-rumors" hidden>You haven’t heard any rumors that are still in play. You can still vote this round.</p>`;
      list = main.querySelector(".rumor-list");
    }

    byId("rumor-count").textContent = `${state.rumors.length} in play`;
    byId("empty-rumors").hidden = state.rumors.length !== 0;
    const previous = new Map([...list.children].map(card => [card.dataset.rumor, card]));
    const template = document.createElement("template");
    const dealt = [];
    for (const rumor of state.rumors) {
      const card = previous.get(rumor.id);
      previous.delete(rumor.id);
      const view = JSON.stringify([rumor, state.investigation_chance]);
      if (card && rumorViews.get(card) === view) continue;

      template.innerHTML = renderRumor(rumor, card?.open);
      const nextCard = template.content.firstElementChild;
      rumorViews.set(nextCard, view);
      wireRumor(nextCard);
      if (card) card.replaceWith(nextCard);
      else list.append(nextCard);
      const seenTier = seenRumors.get(rumor.id);
      if (seenTier === undefined) dealt.push(nextCard);
      else if (seenTier !== rumor.tier) motion.flipIn(nextCard, { axis: "X", duration: 800 });
      seenRumors.set(rumor.id, rumor.tier);
    }
    motion.deal(dealt);

    for (const card of previous.values()) card.remove();
  }

  function renderVote() {
    const voteProgress = '<span class="pill" id="ballot-progress"></span>';
    if (state.i_have_voted) {
      main.innerHTML = `
        <section class="panel"><div class="panel-heading">
          <h2>Ballot submitted</h2>${voteProgress}
        </div><p>Results are counted when everyone votes or the timer ends.</p></section>
        ${renderAccuse()}`;
      wireAccuse();
      return;
    }
    const controls = (player, key, title) => `
      <fieldset>
        <legend>${title}</legend>
        <div class="rating">
          ${Array.from({ length: state.vote_point_limit + 1 }, (_, point) => `
            <label>
              <input type="radio" id="${key}-${player.id}-${point}" name="${key}-${player.id}" data-player="${player.id}" data-score="${key}" value="${point}" ${ballot[player.id][key] === point ? "checked" : ""}>
              <span>${point}</span>
            </label>`).join("")}
        </div>
      </fieldset>`;

    const others = state.players.filter(player => !player.is_you);
    for (const player of others) ballot[player.id] ??= { snake: 0, honesty: 0 };
    const budget = state.vote_budget;
    main.innerHTML = `
      <section class="panel">
        <div class="panel-heading"><h2>Your ballot</h2>${voteProgress}</div>
        <p class="muted">Hand out exactly ${budget} Snake and ${budget} Honesty points. Each Snake point costs that player 1 Reputation; each Honesty point earns them 1. Skipping the vote costs you 1 Reputation.</p>
        <p class="budget" aria-live="polite"><span id="snake-left"></span><span id="honesty-left"></span></p>
        <div class="vote-list">
          ${others.map(player => `
            <div class="vote-row">
              <div class="person">${avatar(player)}<strong>${esc(player.name)}</strong></div>
              <div class="rating-pair">${controls(player, "snake", "Snake")}${controls(player, "honesty", "Honesty")}</div>
            </div>`).join("")}
        </div>
        <button class="primary full" id="btn-cast-vote" data-command>Cast ballot</button>
      </section>
      ${renderAccuse()}`;
    wireAccuse();
    const castButton = byId("btn-cast-vote");
    const refreshBudget = () => {
      const left = key => budget - Object.values(ballot).reduce((sum, points) => sum + points[key], 0);
      const snake = left("snake");
      const honesty = left("honesty");
      const describe = (count, label) => count === 0 ? `${label}: done` : count > 0 ? `${label}: ${count} left` : `${label}: ${-count} too many`;
      byId("snake-left").textContent = describe(snake, "Snake");
      byId("honesty-left").textContent = describe(honesty, "Honesty");
      byId("snake-left").classList.toggle("over", snake < 0);
      byId("honesty-left").classList.toggle("over", honesty < 0);
      castButton.dataset.available = snake === 0 && honesty === 0;
      updateCommandButtons();
    };
    main.querySelectorAll("input[data-score]").forEach(input => {
      input.onchange = () => {
        ballot[input.dataset.player][input.dataset.score] = Number(input.value);
        refreshBudget();
      };
    });
    castButton.onclick = () => {
      send("vote", { ballot });
      if (pending === "vote") motion.fly(castButton, null, { label: "<b>🗳️ Ballot</b><small>sealed</small>" });
    };
    refreshBudget();
  }

  function renderAccuse() {
    const heading = `<div class="panel-heading"><h2>Call the source</h2><span class="pill">+2 or −1</span></div>`;
    if (state.i_have_accused) {
      return `<section class="panel accuse">${heading}<p class="muted">You've made your call this round. Watch the feed.</p></section>`;
    }
    const options = state.rumors.filter(rumor => rumor.accusable);
    if (!options.length) {
      return `<section class="panel accuse">${heading}<p class="muted">No rumor has travelled far enough to trace yet.</p></section>`;
    }
    const suspects = state.players.filter(player => !player.is_you);
    const short = text => text.length > 90 ? `${text.slice(0, 88)}…` : text;
    return `
      <section class="panel accuse">
        ${heading}
        <p class="muted">Think you know who started one? Name them. Right: you gain 2 Reputation and they lose 2, in front of everyone. Wrong: you lose 1.</p>
        <label class="field"><span>The rumor</span>
          <select id="accuse-rumor">${options.map(rumor => `<option value="${rumor.id}">${esc(short(rumor.text))}</option>`).join("")}</select>
        </label>
        <label class="field"><span>Who started it?</span>
          <select id="accuse-suspect">${suspects.map(player => `<option value="${player.id}">${esc(player.name)}</option>`).join("")}</select>
        </label>
        <button class="secondary full" id="btn-accuse" data-command data-available="true">Call it</button>
      </section>`;
  }

  function wireAccuse() {
    const button = byId("btn-accuse");
    if (!button) return;
    button.onclick = () => {
      const rumor = byId("accuse-rumor");
      const suspect = byId("accuse-suspect");
      confirmCommand("accuse", "Call the source?",
        `You're saying ${suspect.selectedOptions[0].text} started this rumor. A wrong guess costs you 1 Reputation.`,
        { rumor_id: rumor.value, suspect_id: suspect.value }, "Call it");
    };
  }

  function renderAwards(awards) {
    if (!awards?.length) return "";
    return `
      <section class="panel awards">
        <div class="panel-heading"><h2>Campus awards</h2><span class="muted">As voted by the gist</span></div>
        <ul class="award-list">
          ${awards.map(award => `
            <li class="award">
              <span class="award-emoji" aria-hidden="true">${esc(award.emoji)}</span>
              <div><p class="award-title">${esc(award.title)}</p><strong>${esc(award.name)}</strong><p class="muted">${esc(award.blurb)}</p></div>
            </li>`).join("")}
        </ul>
      </section>`;
  }

  function renderResults() {
    const results = state.final_results || [];
    let previousScore;
    let rank;
    main.innerHTML = `
      <section class="panel">
        <div class="panel-heading"><h2>Results</h2><span class="muted">Final Reputation</span></div>
        <ol class="results">
          ${results.map((result, index) => {
            if (result.reputation !== previousScore) rank = index + 1;
            previousScore = result.reputation;
            return `
              <li class="result-row${rank === 1 ? " first" : ""}">
                <span class="result-rank">${rank}</span>
                <div>
                  <strong>${esc(result.name)}</strong>
                  <p class="muted">Snake ${result.snake_score} · Honesty ${result.honesty_score}</p>
                  ${result.objective_text ? `<p class="${result.objective_completed ? "bonus" : "muted"}">${result.objective_completed ? "Objective completed" : "Objective missed"} · ${esc(result.objective_text)}</p>` : ""}
                </div>
                <strong class="result-score">${result.reputation}</strong>
              </li>`;
          }).join("")}
        </ol>
      </section>
      ${renderAwards(state.awards)}
      ${renderReveal(state.rumor_reveal || [])}`;
    if (!resultsDealt) {
      resultsDealt = true;
      // Standings land from last place up, then the paper trail turns over.
      const rows = [...main.querySelectorAll(".result-row")].reverse();
      motion.deal(rows, { axis: "X", gap: 160, start: 300 });
      motion.deal(main.querySelectorAll(".award"), { gap: 120, start: 300 + rows.length * 160 });
      motion.deal(main.querySelectorAll(".reveal-list li"), { gap: 140, start: 900 + rows.length * 160 });
    }
  }

  function renderReveal(reveal) {
    if (!reveal.length) return "";
    const truth = { True: "True", "Semi-True": "Partly true", False: "False" };
    return `
      <section class="panel reveal">
        <div class="panel-heading"><h2>The paper trail</h2><span class="muted">Who said what</span></div>
        <ul class="reveal-list">
          ${reveal.map(rumor => `
            <li>
              <p class="rumor-meta">
                <span class="pill truth ${rumor.truth_status.toLowerCase()}">${truth[rumor.truth_status] || esc(rumor.truth_status)}</span>
                <span class="pill tier ${rumor.tier.toLowerCase()}">${esc(rumor.tier)}</span>
              </p>
              <p class="rumor-text">${esc(rumor.text)}</p>
              <p class="muted">
                ${rumor.origin ? `Started with <strong>${esc(rumor.origin)}</strong>.` : ""}
                ${rumor.trail.map(step => `${esc(step.from)} → ${esc(step.to)} <small>(R${step.round})</small>`).join(", ")}
                ${rumor.debunked_by ? ` · Exposed by <strong>${esc(rumor.debunked_by)}</strong>` : ""}
                ${rumor.sourced_by ? ` · Source called by <strong>${esc(rumor.sourced_by)}</strong>` : ""}
              </p>
            </li>`).join("")}
        </ul>
      </section>`;
  }

  function renderPlayers() {
    players.innerHTML = `
      <section class="panel">
        <div class="panel-heading"><h2>Players</h2><span class="muted">${state.players.length}</span></div>
        <ul class="players-list">
          ${state.players.map(player => `
            <li class="player-row" data-player="${player.id}">
              <div class="person">${avatar(player)}<div>
                <strong>${esc(player.name)}${player.is_you ? " <span class='muted'>(you)</span>" : ""}</strong>
                <p class="muted">${esc(player.descriptor)}${player.is_host ? " · Host" : ""}</p>
              </div></div>
              ${state.phase !== "lobby" ? `<span class="player-score" aria-label="${player.reputation} Reputation">${player.reputation} <small>Rep</small></span>` : ""}
            </li>`).join("")}
        </ul>
      </section>`;
    const arrivals = state.players.filter(player => !seenPlayers.has(player.id));
    arrivals.forEach(player => seenPlayers.add(player.id));
    motion.deal(arrivals.map(player => players.querySelector(`[data-player="${CSS.escape(player.id)}"]`)), { gap: 90, lift: 8 });
  }

  function renderFeed() {
    feed.innerHTML = state.rumor_feed.length ? `
      <section class="panel"><h2>Rumor activity</h2>
        <ul class="feed-list">
          ${[...state.rumor_feed].reverse().map(event => `<li class="feed-${esc(event.kind.toLowerCase())}"><strong>${esc(event.kind)}</strong><span>${esc(event.text)}</span></li>`).join("")}
        </ul>
      </section>` : "";
  }

  byId("guide-open").onclick = () => guide.showModal();
  const photoViewer = byId("photo-viewer");
  document.addEventListener("click", event => {
    const button = event.target.closest(".avatar-button");
    if (!button) return;
    byId("photo-viewer-image").src = button.dataset.photo;
    byId("photo-viewer-title").textContent = button.dataset.name;
    photoViewer.showModal();
  });
  photoViewer.addEventListener("click", event => { if (event.target === photoViewer) photoViewer.close(); });
  connect();
})();
