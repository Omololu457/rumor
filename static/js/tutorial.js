// "How to play" walkthrough: a small animated card table that plays itself,
// scene by scene, inside the guide dialog. No video file, just HTML and CSS.
(() => {
  const root = document.getElementById("tutorial");
  const dialog = document.getElementById("guide");
  if (!root || !dialog) return;

  const SCENE_MS = 6200;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const seats = {
    zara: { name: "Zara", photo: "/static/personas/zara-adeola.jpg", x: 15, y: 30 },
    chike: { name: "Chike", photo: "/static/personas/chike-fashola.jpg", x: 50, y: 13 },
    kemi: { name: "Kemi", photo: "/static/personas/kemi-fashola.jpg", x: 85, y: 30 },
    you: { name: "You", photo: null, x: 50, y: 84 },
  };

  const RUMOR_ONE = { category: "Rich kid", text: "Chike’s father paid ₦5M to make his failed exam result disappear." };
  const RUMOR_TWO = { category: "Drugs", text: "Kemi sells her ADHD pills in the hostel during exam week." };

  // Each scene sets the table's resting state; its effects animate the change.
  const scenes = [
    {
      title: "You’re dealt secret gist",
      text: "Everyone starts with a couple of rumors only they know. A green card is still private.",
      rumor: RUMOR_ONE, tier: "Green", heard: 1, holders: ["you"],
      reps: { you: 0, zara: 0, chike: 0, kemi: 0 },
      fx: deal,
    },
    {
      title: "Pass it on",
      text: "On your turn, whisper a rumor you’ve heard to one player. You earn 2 Influence, and now they can pass it on too.",
      rumor: RUMOR_ONE, tier: "Green", heard: 2, holders: ["you", "kemi"],
      reps: { you: 0, zara: 0, chike: 0, kemi: 0 },
      fx: () => { fly("you", "kemi", 300); pop("you", "+2 Influence", "gold", 1300); },
    },
    {
      title: "It goes public",
      text: "Once 3 people have heard it, the card turns Yellow and lands on everyone’s board. The person it’s about loses 1 Reputation.",
      rumor: RUMOR_ONE, tier: "Yellow", heard: 3, holders: ["you", "kemi", "zara"],
      reps: { you: 0, zara: 0, chike: -1, kemi: 0 },
      fx: () => { fly("kemi", "zara", 300); later(1300, () => flash("tier")); pop("chike", "−1 Rep", "bad", 1500); later(1500, broadcast); },
    },
    {
      title: "Red alert",
      text: "At 5 listeners it turns Red and its subject loses 2 more. Now the whole campus is talking.",
      rumor: RUMOR_ONE, tier: "Red", heard: 5, holders: ["you", "kemi", "zara"],
      reps: { you: 0, zara: 0, chike: -3, kemi: 0 },
      fx: () => { fly("zara", "chike", 200, true); later(900, () => flash("tier")); later(900, () => shake()); pop("chike", "−2 Rep", "bad", 1100); },
    },
    {
      title: "Or dig for the truth",
      text: "Instead of spreading, investigate any card you can see. True? Only you find out. False? It’s exposed and you earn 3 Reputation. More Influence means better odds.",
      rumor: RUMOR_ONE, tier: "Red", heard: 5, holders: ["you", "kemi", "zara"], stamp: "False · Exposed",
      reps: { you: 3, zara: 0, chike: -3, kemi: 0 },
      fx: () => { magnify(); pop("you", "+3 Rep", "good", 2300); },
    },
    {
      title: "Rate the table",
      text: "After every action phase, hand out exactly 3 Snake points (−1 each) and 3 Honesty points (+1 each) to the others.",
      rumor: null, holders: [],
      reps: { you: 3, zara: -3, chike: -3, kemi: 3 },
      fx: () => {
        [0, 1, 2].forEach(i => chip("🐍", "you", "zara", 300 + i * 260));
        [0, 1, 2].forEach(i => chip("😇", "you", "kemi", 1300 + i * 260));
        pop("zara", "−3 Rep", "bad", 1300);
        pop("kemi", "+3 Rep", "good", 2300);
      },
    },
    {
      title: "Call the source",
      text: "Once per vote, name who you think started a rumor. Right: you get +2, they get −2, and everyone is told. Wrong: you lose 1.",
      rumor: RUMOR_TWO, tier: "Yellow", heard: 3, holders: ["you", "kemi", "zara"], stamp: "Receipts · Zara",
      reps: { you: 5, zara: -5, chike: -3, kemi: 3 },
      fx: () => { point("you", "zara", 400); pop("you", "+2 Rep", "good", 2000); pop("zara", "−2 Rep", "bad", 2100); },
    },
    {
      title: "Win the gist",
      text: "5 rounds, each with a campus event that bends the rules. Your secret objective is worth +4 at the end. Highest Reputation wins.",
      rumor: null, holders: [], event: "Owambe weekend: spreading pays extra",
      reps: { you: 9, zara: -5, chike: -3, kemi: 3 },
      fx: () => { pop("you", "+4 Objective", "gold", 700); later(1500, () => crown("you")); },
    },
  ];

  // ---------- Build the table ----------

  const seatHtml = Object.entries(seats).map(([key, seat]) => `
    <div class="tut-seat" data-seat="${key}" style="left:${seat.x}%;top:${seat.y}%">
      ${seat.photo ? `<img src="${seat.photo}" alt="">` : '<span class="tut-you">YOU</span>'}
      <span class="tut-name">${seat.name}</span>
      <span class="tut-rep"><b>0</b> Rep</span>
    </div>`).join("");

  root.innerHTML = `
    <div class="tut-stage" aria-hidden="true">
      <div class="tut-table"></div>
      ${seatHtml}
      <div class="tut-backs"><span></span><span></span></div>
      <div class="tut-card">
        <div class="tut-card-top"><span class="tut-cat"></span><span class="tut-pill"></span></div>
        <p class="tut-text"></p>
        <div class="tut-dots"><i></i><i></i><i></i><i></i><i></i><span>heard it</span></div>
        <div class="tut-stamp"></div>
      </div>
      <div class="tut-event"></div>
      <div class="tut-fx"></div>
    </div>
    <div class="tut-caption" aria-live="polite">
      <p class="tut-step"></p>
      <h3 class="tut-title"></h3>
      <p class="tut-body"></p>
    </div>
    <div class="tut-controls">
      <button type="button" class="tut-btn" data-go="prev" aria-label="Previous step">‹</button>
      <button type="button" class="tut-btn tut-play" data-go="toggle" aria-label="Pause"><span></span></button>
      <div class="tut-progress">${scenes.map((scene, i) => `<button type="button" data-scene="${i}" aria-label="Step ${i + 1}: ${scene.title}"><i></i></button>`).join("")}</div>
      <button type="button" class="tut-btn" data-go="next" aria-label="Next step">›</button>
    </div>`;

  const stage = root.querySelector(".tut-stage");
  const fxLayer = root.querySelector(".tut-fx");
  const card = root.querySelector(".tut-card");
  const playButton = root.querySelector(".tut-play");
  const steps = [...root.querySelectorAll(".tut-progress button")];

  let index = 0;
  let playing = !reduceMotion;
  let timers = [];
  let sceneStart = 0;
  let remaining = SCENE_MS;

  function later(ms, fn) {
    timers.push(setTimeout(fn, reduceMotion ? 0 : ms));
  }
  function clearTimers() {
    timers.forEach(clearTimeout);
    timers = [];
    fxLayer.innerHTML = "";
    [card, stage.querySelector(".tut-backs")].forEach(node => node.getAnimations().forEach(animation => animation.cancel()));
    card.classList.remove("shake", "flash");
    stage.querySelectorAll(".tut-seat").forEach(seat => seat.classList.remove("pulse", "crowned"));
  }
  function at(key) {
    return seats[key];
  }

  // ---------- Effects ----------

  // One-shot animations: if they never run, everything is still in its resting place.
  function deal() {
    if (reduceMotion) return;
    card.animate([
      { transform: "translate(-50%, 140%) rotate(10deg)", opacity: 0 },
      { transform: "translate(-50%, -50%) rotate(0)", opacity: 1 },
    ], { duration: 700, delay: 350, easing: "cubic-bezier(.2,1.1,.4,1)", fill: "backwards" });
    stage.querySelector(".tut-backs").animate([
      { transform: "translate(-50%, 160%)", opacity: 0 },
      { transform: "translate(-50%, -50%)", opacity: 1 },
    ], { duration: 600, easing: "ease-out", fill: "backwards" });
  }

  function fly(from, to, delay, offstage = false) {
    later(delay, () => {
      const node = document.createElement("div");
      node.className = "tut-flyer";
      fxLayer.append(node);
      const a = at(from);
      const b = offstage ? { x: 108, y: 55 } : at(to);
      node.animate([
        { left: `${a.x}%`, top: `${a.y}%`, transform: "translate(-50%,-50%) scale(.6) rotate(-8deg)", opacity: 0 },
        { offset: .15, opacity: 1 },
        { left: `${b.x}%`, top: `${b.y}%`, transform: "translate(-50%,-50%) scale(1) rotate(6deg)", opacity: 1, offset: .85 },
        { left: `${b.x}%`, top: `${b.y}%`, transform: "translate(-50%,-50%) scale(.4)", opacity: 0 },
      ], { duration: reduceMotion ? 1 : 1100, easing: "cubic-bezier(.3,.7,.3,1)", fill: "forwards" });
      if (!offstage) later(950, () => stage.querySelector(`[data-seat="${to}"]`)?.classList.add("pulse"));
    });
  }

  function chip(emoji, from, to, delay) {
    later(delay, () => {
      const node = document.createElement("div");
      node.className = "tut-chip";
      node.textContent = emoji;
      fxLayer.append(node);
      const a = at(from);
      const b = at(to);
      node.animate([
        { left: `${a.x}%`, top: `${a.y}%`, transform: "translate(-50%,-50%) scale(.5)", opacity: 0 },
        { offset: .2, opacity: 1 },
        { left: `${(a.x + b.x) / 2}%`, top: `${Math.min(a.y, b.y) - 4}%`, transform: "translate(-50%,-50%) scale(1.15)", offset: .55 },
        { left: `${b.x}%`, top: `${b.y}%`, transform: "translate(-50%,-50%) scale(.7)", opacity: 0 },
      ], { duration: reduceMotion ? 1 : 900, easing: "ease-in-out", fill: "forwards" });
    });
  }

  function pop(key, text, kind, delay) {
    later(delay, () => {
      const seat = at(key);
      const node = document.createElement("div");
      node.className = `tut-pop ${kind}`;
      node.textContent = text;
      node.style.left = `${seat.x}%`;
      node.style.top = `${seat.y - 13}%`;
      fxLayer.append(node);
      stage.querySelector(`[data-seat="${key}"] .tut-rep`)?.classList.add("bump");
      later(500, () => stage.querySelector(`[data-seat="${key}"] .tut-rep`)?.classList.remove("bump"));
    });
  }

  function flash() {
    card.classList.remove("flash");
    void card.offsetWidth;
    card.classList.add("flash");
  }
  function shake() {
    card.classList.remove("shake");
    void card.offsetWidth;
    card.classList.add("shake");
  }
  function broadcast() {
    stage.querySelectorAll(".tut-seat").forEach(seat => seat.classList.add("pulse"));
    const node = document.createElement("div");
    node.className = "tut-banner";
    node.textContent = "Breaking gist · everyone can see it";
    fxLayer.append(node);
  }
  function magnify() {
    const glass = document.createElement("div");
    glass.className = "tut-glass";
    fxLayer.append(glass);
    card.classList.add("stamp-later");
  }
  function point(from, to, delay) {
    later(delay, () => {
      const a = at(from);
      const b = at(to);
      const line = document.createElement("div");
      line.className = "tut-point";
      const dx = b.x - a.x;
      const dy = (b.y - a.y) * (stage.clientHeight / stage.clientWidth);
      line.style.left = `${a.x}%`;
      line.style.top = `${a.y}%`;
      line.style.setProperty("--len", `${Math.hypot(dx, dy) - 6}%`);
      line.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
      fxLayer.append(line);
      later(900, () => stage.querySelector(`[data-seat="${to}"]`)?.classList.add("pulse"));
    });
  }
  function crown(key) {
    stage.querySelector(`[data-seat="${key}"]`)?.classList.add("crowned");
  }

  // ---------- Scene control ----------

  function show(next) {
    clearTimers();
    index = (next + scenes.length) % scenes.length;
    const scene = scenes[index];

    stage.dataset.tier = (scene.tier || "green").toLowerCase();
    stage.classList.toggle("no-card", !scene.rumor);
    if (scene.rumor) {
      card.querySelector(".tut-cat").textContent = scene.rumor.category;
      card.querySelector(".tut-text").textContent = scene.rumor.text;
      card.querySelector(".tut-pill").textContent = scene.tier;
      card.querySelectorAll(".tut-dots i").forEach((dot, i) => dot.classList.toggle("on", i < scene.heard));
    }
    const stamp = card.querySelector(".tut-stamp");
    stamp.textContent = scene.stamp || "";
    card.classList.remove("stamped", "stamp-later");
    void card.offsetWidth; // restart the stamp animation
    card.classList.toggle("stamped", Boolean(scene.stamp));
    root.querySelector(".tut-event").textContent = scene.event ? `★ ${scene.event}` : "";
    stage.classList.toggle("has-event", Boolean(scene.event));
    stage.classList.toggle("dimmed", index === 4 || index === 6);

    for (const [key, value] of Object.entries(scene.reps)) {
      const seat = stage.querySelector(`[data-seat="${key}"]`);
      seat.classList.toggle("holding", scene.holders.includes(key));
      seat.querySelector(".tut-rep b").textContent = value > 0 ? `+${value}` : value;
      seat.querySelector(".tut-rep").dataset.sign = value > 0 ? "up" : value < 0 ? "down" : "";
    }

    root.querySelector(".tut-step").textContent = `Step ${index + 1} of ${scenes.length}`;
    root.querySelector(".tut-title").textContent = scene.title;
    root.querySelector(".tut-body").textContent = scene.text;
    steps.forEach((step, i) => {
      step.classList.toggle("done", i < index);
      step.classList.toggle("current", i === index);
      step.setAttribute("aria-current", i === index ? "step" : "false");
    });

    scene.fx?.();
    remaining = SCENE_MS;
    schedule();
  }

  let advanceTimer;
  function schedule() {
    clearTimeout(advanceTimer);
    root.classList.toggle("paused", !playing);
    steps.forEach(step => step.querySelector("i").getAnimations().forEach(animation => animation.cancel()));
    const bar = steps[index].querySelector("i");
    const done = 1 - remaining / SCENE_MS;
    const animation = bar.animate([{ transform: `scaleX(${done})` }, { transform: "scaleX(1)" }],
      { duration: remaining, fill: "forwards" });
    if (!playing) {
      animation.pause();
      return;
    }
    sceneStart = performance.now();
    advanceTimer = setTimeout(() => show(index + 1), remaining);
  }

  function setPlaying(value) {
    if (playing && !value) remaining = Math.max(0, remaining - (performance.now() - sceneStart));
    playing = value;
    playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
    schedule();
  }

  root.querySelector(".tut-controls").addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.scene) show(Number(button.dataset.scene));
    else if (button.dataset.go === "next") show(index + 1);
    else if (button.dataset.go === "prev") show(index - 1);
    else if (button.dataset.go === "toggle") setPlaying(!playing);
  });
  stage.addEventListener("click", () => setPlaying(!playing));

  // Start fresh whenever the guide opens; stop when it closes.
  new MutationObserver(() => {
    if (dialog.open) {
      playing = !reduceMotion;
      playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
      show(0);
    } else {
      clearTimeout(advanceTimer);
      clearTimers();
    }
  }).observe(dialog, { attributes: true, attributeFilter: ["open"] });
})();
