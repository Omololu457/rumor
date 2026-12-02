// Practice round: a hands-on tutorial. The player presses the real game's
// buttons (open a card, pass it on, investigate, vote, call the source) at a
// scripted table, and a coach explains what just happened. Runs entirely on
// the phone; nothing is sent to the server.
(() => {
  const PEOPLE = {
    kemi: { name: "Kemi Fashola", first: "Kemi", photo: "/static/personas/kemi-fashola.jpg" },
    zara: { name: "Zara Adeola", first: "Zara", photo: "/static/personas/zara-adeola.jpg" },
    chike: { name: "Chike Fashola", first: "Chike", photo: "/static/personas/chike-fashola.jpg" },
  };
  const OTHERS = Object.keys(PEOPLE);
  const BUDGET = 3;
  const MAX_POINTS = 3;
  // How the practice table votes, before your ballot is added.
  const BOT_BALLOTS = {
    kemi: { snake: { you: 2, zara: 1 }, honesty: { chike: 3 } },
    zara: { snake: { kemi: 2, chike: 1 }, honesty: { you: 2, chike: 1 } },
    chike: { snake: { zara: 2, kemi: 1 }, honesty: { you: 1, kemi: 2 } },
  };
  const STEP_COUNT = 6;

  let dialog;
  let body;
  let s;

  function fresh() {
    return {
      step: 0,         // 0 open card · 1 spread · 2 public · 3 investigate · 4 vote · 5 source · 6 done
      phase: "open",
      rep: { you: 0, kemi: 0, zara: 0, chike: 0 },
      influence: 0,
      openCard: null,
      recipient: null,
      passedTo: null,
      passedOn: null,
      rumorOne: { heard: 1, tier: "Green" },
      exposed: false,
      ballot: Object.fromEntries(OTHERS.map(key => [key, { snake: 0, honesty: 0 }])),
      voteResult: null,
      suspect: "kemi",
      sourceResult: null,
    };
  }

  const esc = value => {
    const node = document.createElement("span");
    node.textContent = value ?? "";
    return node.innerHTML;
  };
  const name = key => (key === "you" ? "You" : PEOPLE[key].first);
  const signed = n => (n > 0 ? `+${n}` : `${n}`);

  // ---------- What the coach says at each step ----------

  function coach() {
    switch (s.phase) {
      case "open": return {
        title: "This is your rumor board",
        text: "You’re at a practice table with Kemi, Zara and Chike. Only you can see your phone. You’ve been dealt one secret rumor. Tap the card to see what you can do with it.",
      };
      case "spread": return {
        title: "Pass it on",
        text: "Pick someone under “Pass to”, then press Spread. Spreading earns Influence, and Influence makes your investigations more likely to work.",
      };
      case "public": return {
        title: "It went public",
        text: `${name(s.passedTo)} passed it to ${name(s.passedOn)}. Three people have heard it now, so the card turned Yellow: everyone can see it, and Chike, who it’s about, lost 1 Reputation. At 5 listeners it turns Red and costs him 2 more.`,
        next: "Next",
      };
      case "investigate": return {
        title: "Dig for the truth",
        text: "A rumor about Kemi just went public. Nobody told you directly, so you can’t pass it on, but you can investigate it. Open the card and press Investigate.",
      };
      case "exposed": return {
        title: "Exposed!",
        text: "It was false, so you exposed it and earned 3 Reputation. If it had been true, you’d have learned that privately instead. Investigations don’t always work: the more Influence you have, the better your odds.",
        next: "On to the vote",
      };
      case "vote": return {
        title: "Rate the table",
        text: `Every round ends with a vote. Hand out exactly ${BUDGET} Snake points and ${BUDGET} Honesty points to the others. Each Snake point costs that player 1 Reputation; each Honesty point earns them 1.`,
      };
      case "voted": {
        const r = s.voteResult;
        return {
          title: `Snake of the round: ${r.snakeNames}`,
          text: `Everyone’s ballots are counted together and announced on the big screen. You got ${r.you.snake} Snake and ${r.you.honesty} Honesty, so your Reputation moved ${signed(r.you.honesty - r.you.snake)}. Not voting costs you 1, so always vote.`,
          next: "Next",
        };
      }
      case "source": return {
        title: "Call the source",
        text: "Once per vote you can guess who started a rumor. Right: you gain 2 Reputation and they lose 2, in front of everyone. Wrong: you lose 1. Who started the rumor about Kemi?",
      };
      case "sourced": return s.sourceResult === "right"
        ? { title: "Caught them!", text: "Zara started it. You gained 2 Reputation and she lost 2. In a real game the whole table sees who you caught.", next: "See the results" }
        : { title: "Not quite", text: `It wasn’t ${name(s.suspect)}. Zara started it, so you lost 1 Reputation. Watch who seems to know a rumor first.`, next: "See the results" };
      default: return {
        title: "You’re ready",
        text: "The real game is 5 rounds of this, with a timer, a campus event that bends the rules each round, a private role ability and a secret objective worth 4 Reputation. Highest Reputation wins.",
      };
    }
  }

  // ---------- The board ----------

  function card({ id, category, tier, text, heard, source, held, canAct, open, controls }) {
    const body = `
      <span class="rumor-meta">
        <span class="category">${esc(category)}</span>
        <span class="pill tier ${tier.toLowerCase()}">${esc(tier)}</span>
      </span>
      <span class="rumor-text">${esc(text)}</span>
      <span class="rumor-footer"><span>${heard} reached · ${esc(source)}</span>${canAct ? '<span class="card-arrow"><span class="actions-open">Choose action</span><span class="actions-close">Close actions</span></span>' : ""}</span>`;
    if (!canAct) return `<article class="rumor readonly${held ? "" : ""}" data-card="${id}">${body}</article>`;
    return `<details class="rumor" data-card="${id}" ${open ? "open" : ""}><summary>${body}</summary><div class="rumor-controls">${controls}</div></details>`;
  }

  function rumorOne() {
    const r = s.rumorOne;
    const acting = s.phase === "open" || s.phase === "spread";
    const targets = OTHERS.filter(key => key !== "chike" || true);
    const controls = `
      <div class="spread-control">
        <fieldset class="recipients">
          <legend>Pass to</legend>
          <div class="recipient-list">
            ${targets.map(key => `
              <label class="recipient-option">
                <input type="radio" name="practice-recipient" value="${key}" ${s.recipient === key ? "checked" : ""}>
                <span>${esc(PEOPLE[key].name)}</span>
              </label>`).join("")}
          </div>
        </fieldset>
        <button type="button" class="primary full" data-act="spread" ${s.recipient ? "" : "disabled"}>Spread · +2 Influence</button>
      </div>
      <button type="button" class="secondary full" disabled>Investigate this rumor</button>
      <p class="investigation-odds">For practice, pass this one on.</p>`;
    return card({
      id: "one", category: "Rich kid", tier: r.tier, heard: r.heard,
      text: "Chike’s father paid ₦5M to make his failed exam result disappear.",
      source: s.passedTo ? `You passed it to ${name(s.passedTo)}` : "You heard it first",
      canAct: acting, open: s.openCard === "one", controls,
    });
  }

  function rumorTwo() {
    if (!["investigate", "exposed", "vote", "voted", "source", "sourced", "done"].includes(s.phase)) return "";
    const exposed = s.exposed;
    const chance = 35 + s.influence * 2;
    return card({
      id: "two", category: "Drugs", tier: exposed ? "Exposed" : "Yellow", heard: 3,
      text: "Kemi sells her ADHD pills in the hostel during exam week.",
      source: exposed ? "False · exposed by you" : "Public",
      canAct: s.phase === "investigate", open: s.openCard === "two",
      controls: `
        <div class="spread-control"><p class="muted">Everyone is talking about this one, but nobody told you directly, so you can’t pass it on.</p></div>
        <button type="button" class="secondary full" data-act="investigate">Investigate this rumor</button>
        <p class="investigation-odds">${chance}% chance to learn the truth. A false rumor gets exposed.</p>`,
    });
  }

  function ballotView() {
    const left = key => BUDGET - OTHERS.reduce((sum, other) => sum + s.ballot[other][key], 0);
    const describe = (count, label) => count === 0 ? `${label}: done` : count > 0 ? `${label}: ${count} left` : `${label}: ${-count} too many`;
    const ready = left("snake") === 0 && left("honesty") === 0;
    const controls = (key, category, title) => `
      <fieldset>
        <legend>${title}</legend>
        <div class="rating">
          ${Array.from({ length: MAX_POINTS + 1 }, (_, point) => `
            <label>
              <input type="radio" name="practice-${category}-${key}" data-vote="${key}" data-category="${category}" value="${point}" ${s.ballot[key][category] === point ? "checked" : ""}>
              <span>${point}</span>
            </label>`).join("")}
        </div>
      </fieldset>`;
    return `
      <section class="panel">
        <div class="panel-heading"><h2>Your ballot</h2></div>
        <p class="budget"><span class="${left("snake") < 0 ? "over" : ""}">${describe(left("snake"), "Snake")}</span><span class="${left("honesty") < 0 ? "over" : ""}">${describe(left("honesty"), "Honesty")}</span></p>
        <div class="vote-list">
          ${OTHERS.map(key => `
            <div class="vote-row">
              <div class="person"><img class="avatar" src="${PEOPLE[key].photo}" alt=""><strong>${esc(PEOPLE[key].name)}</strong></div>
              <div class="rating-pair">${controls(key, "snake", "Snake")}${controls(key, "honesty", "Honesty")}</div>
            </div>`).join("")}
        </div>
        <button type="button" class="primary full" data-act="vote" ${ready ? "" : "disabled"}>Cast ballot</button>
      </section>`;
  }

  function sourceView() {
    return `
      <section class="panel accuse">
        <div class="panel-heading"><h2>Call the source</h2><span class="pill">+2 or −1</span></div>
        <label class="field"><span>The rumor</span>
          <select disabled><option>Kemi sells her ADHD pills in the hostel during exam week.</option></select>
        </label>
        <label class="field"><span>Who started it?</span>
          <select id="practice-suspect">
            ${OTHERS.map(key => `<option value="${key}" ${s.suspect === key ? "selected" : ""}>${esc(PEOPLE[key].name)}</option>`).join("")}
          </select>
        </label>
        <button type="button" class="secondary full" data-act="accuse">Call it</button>
      </section>`;
  }

  function standings() {
    const rows = ["you", ...OTHERS].sort((a, b) => s.rep[b] - s.rep[a]);
    return `
      <section class="panel">
        <div class="panel-heading"><h2>Practice results</h2><span class="muted">Reputation</span></div>
        <ol class="results">
          ${rows.map((key, index) => `
            <li class="result-row${index === 0 ? " first" : ""}">
              <span class="result-rank">${index + 1}</span>
              <div><strong>${key === "you" ? "You" : esc(PEOPLE[key].name)}</strong></div>
              <strong class="result-score">${s.rep[key]}</strong>
            </li>`).join("")}
        </ol>
      </section>
      <div class="practice-finish">
        <button type="button" class="secondary" data-act="restart">Practice again</button>
        <button type="button" class="primary" data-act="close">I’m ready</button>
      </div>`;
  }

  function table() {
    if (s.phase === "vote") return ballotView();
    if (s.phase === "source") return sourceView();
    if (s.phase === "done") return standings();
    return `<div class="rumor-list">${rumorOne()}${rumorTwo()}</div>`;
  }

  function stepIndex() {
    return { open: 0, spread: 0, public: 1, investigate: 2, exposed: 2, vote: 3, voted: 3, source: 4, sourced: 4, done: 5 }[s.phase];
  }

  function render() {
    const say = coach();
    const index = stepIndex();
    body.innerHTML = `
      <div class="practice-progress" aria-hidden="true">${Array.from({ length: STEP_COUNT }, (_, i) => `<i class="${i < index ? "done" : i === index ? "current" : ""}"></i>`).join("")}</div>
      <div class="practice-coach" aria-live="polite">
        <p class="look-kicker">Step ${index + 1} of ${STEP_COUNT}</p>
        <strong>${esc(say.title)}</strong>
        <p>${esc(say.text)}</p>
        ${say.next ? `<button type="button" class="primary" data-act="next">${esc(say.next)}</button>` : ""}
      </div>
      <div class="practice-scores">
        <div class="stats">
          <div><strong>${s.rep.you}</strong><span>Reputation</span></div>
          <div><strong>${s.influence}</strong><span>Influence</span></div>
        </div>
        <ul class="practice-table" aria-label="The practice table">
          ${OTHERS.map(key => `<li data-seat="${key}"><img class="avatar" src="${PEOPLE[key].photo}" alt=""><span>${PEOPLE[key].first}</span><b>${signed(s.rep[key])}</b></li>`).join("")}
        </ul>
      </div>
      <div class="practice-board">${table()}</div>`;
  }

  function pop(target, label, tone) {
    const anchor = body.querySelector(target);
    if (!anchor) return;
    const node = document.createElement("span");
    node.className = `practice-pop ${tone}`;
    node.textContent = label;
    anchor.append(node);
    setTimeout(() => node.remove(), 1600);
  }

  // ---------- What the player's taps do ----------

  function act(action) {
    if (action === "next") {
      s.phase = { public: "investigate", exposed: "vote", voted: "source", sourced: "done" }[s.phase] || s.phase;
      s.openCard = null;
      render();
      body.scrollIntoView?.({ block: "start" });
      return;
    }
    if (action === "spread" && s.recipient) {
      s.passedTo = s.recipient;
      s.influence += 2;
      s.rumorOne.heard = 2;
      s.phase = "public";
      s.openCard = null;
      s.passedOn = OTHERS.find(key => key !== s.passedTo && key !== "chike") || "kemi";
      render();
      pop(".practice-scores .stats div:nth-child(2)", "+2 Influence", "good");
      // A moment later, they pass it on and it goes public.
      s.rumorOne.heard = 3;
      s.rumorOne.tier = "Yellow";
      s.rep.chike -= 1;
      setTimeout(() => {
        if (!dialog.open || s.phase !== "public") return;
        render();
        pop('[data-seat="chike"]', "−1 Rep", "bad");
      }, 900);
      return;
    }
    if (action === "investigate") {
      s.exposed = true;
      s.rep.you += 3;
      s.phase = "exposed";
      s.openCard = null;
      render();
      pop(".practice-scores .stats div:first-child", "+3 Rep", "good");
      return;
    }
    if (action === "vote") {
      const received = Object.fromEntries(["you", ...OTHERS].map(key => [key, { snake: 0, honesty: 0 }]));
      for (const [voter, ballot] of Object.entries(BOT_BALLOTS)) {
        for (const category of ["snake", "honesty"]) {
          for (const [target, points] of Object.entries(ballot[category])) {
            if (target !== voter) received[target][category] += points;
          }
        }
      }
      for (const key of OTHERS) {
        received[key].snake += s.ballot[key].snake;
        received[key].honesty += s.ballot[key].honesty;
      }
      for (const key of Object.keys(received)) s.rep[key] += received[key].honesty - received[key].snake;
      const most = Math.max(...Object.values(received).map(r => r.snake));
      const snakes = Object.keys(received).filter(key => received[key].snake === most).map(name);
      s.voteResult = { you: received.you, snakeNames: snakes.join(" and ") };
      s.phase = "voted";
      render();
      return;
    }
    if (action === "accuse") {
      s.suspect = body.querySelector("#practice-suspect").value;
      if (s.suspect === "zara") { s.sourceResult = "right"; s.rep.you += 2; s.rep.zara -= 2; }
      else { s.sourceResult = "wrong"; s.rep.you -= 1; }
      s.phase = "sourced";
      render();
      pop(".practice-scores .stats div:first-child", s.sourceResult === "right" ? "+2 Rep" : "−1 Rep", s.sourceResult === "right" ? "good" : "bad");
      return;
    }
    if (action === "restart") {
      s = fresh();
      render();
      return;
    }
    if (action === "close") dialog.close();
  }

  function build() {
    dialog = document.createElement("dialog");
    dialog.id = "practice";
    dialog.className = "guide practice";
    dialog.setAttribute("aria-labelledby", "practice-title");
    dialog.innerHTML = `
      <div class="panel-heading">
        <h2 id="practice-title">Practice round</h2>
        <form method="dialog"><button class="secondary" type="submit">Close</button></form>
      </div>
      <div class="practice-body"></div>`;
    document.body.append(dialog);
    body = dialog.querySelector(".practice-body");

    body.addEventListener("click", event => {
      const button = event.target.closest("[data-act]");
      if (button && !button.disabled) act(button.dataset.act);
    });
    body.addEventListener("toggle", event => {
      const details = event.target;
      if (details.tagName !== "DETAILS") return;
      s.openCard = details.open ? details.dataset.card : (s.openCard === details.dataset.card ? null : s.openCard);
      if (details.open && s.phase === "open" && details.dataset.card === "one") {
        s.phase = "spread";
        render();
      }
    }, true);
    body.addEventListener("change", event => {
      const input = event.target;
      if (input.name === "practice-recipient") {
        s.recipient = input.value;
        render();
      } else if (input.dataset.vote) {
        s.ballot[input.dataset.vote][input.dataset.category] = Number(input.value);
        const keep = input.id || null;
        render();
        if (keep) body.querySelector(`#${keep}`)?.focus();
      } else if (input.id === "practice-suspect") {
        s.suspect = input.value;
      }
    });
  }

  window.ItanPractice = {
    open() {
      if (!dialog) build();
      s = fresh();
      render();
      if (!dialog.open) dialog.showModal();
    },
    close() {
      if (dialog?.open) dialog.close();
    },
  };
})();
