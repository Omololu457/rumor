// Cardboard-card motion: dealing face-down cards that flip over, cards that
// fly across the table when a rumor is passed, and a little tilt when you
// press or hover a card. Pure CSS 3D transforms driven by the Web Animations
// API. Everything is skipped for people who ask for reduced motion.
window.Cards3D = (() => {
  const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canAnimate = el => el && typeof el.animate === "function" && !calm();
  const PERSPECTIVE = "perspective(900px)";

  // Temporary card back laid over a card while it is still face-down.
  function addBack(el) {
    const back = document.createElement("span");
    back.className = "c3d-back";
    back.setAttribute("aria-hidden", "true");
    back.innerHTML = '<span class="c3d-back-mark">Ìtàn</span>';
    // A closed <details> only shows its <summary>, so the back goes there.
    (el.tagName === "DETAILS" ? el.querySelector("summary") : el)?.append(back);
    return back;
  }

  // Turn a card from face-down to face-up, like it was just dealt to you.
  // The swap from back to face happens when the card is edge-on (90deg), so
  // the mirrored front is never seen.
  function flipIn(el, { delay = 0, duration = 720, axis = "Y", lift = 18 } = {}) {
    if (!canAnimate(el)) return;
    const back = addBack(el);
    const rot = deg => `${PERSPECTIVE} translateZ(${deg === 0 ? 0 : lift}px) rotate${axis}(${deg}deg)`;
    const fill = delay ? "backwards" : "none";
    const card = el.animate([
      { transform: `${rot(-180)} translateY(-14px) scale(.92)`, offset: 0 },
      { transform: `${rot(-90)} translateY(-6px) scale(1.02)`, offset: 0.5 },
      { transform: `${rot(12)} scale(1.01)`, offset: 0.8 },
      { transform: `${PERSPECTIVE} rotate${axis}(0deg)` },
    ], { duration, delay, easing: "cubic-bezier(.3,.7,.3,1)", fill });
    // Without fill the back stays invisible if the animation never runs.
    back.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.5001 }, { opacity: 0 }],
      { duration, delay, fill });
    const done = () => back.remove();
    card.finished.then(done, done);
    setTimeout(done, delay + duration + 400);
  }

  // Deal a whole list of cards one after another.
  function deal(cards, { gap = 110, start = 0, ...options } = {}) {
    [...cards].forEach((card, i) => flipIn(card, { delay: start + i * gap, ...options }));
  }

  // A small copy of the card flies from one place to another along an arc,
  // spinning like it was flicked across the table.
  function fly(fromEl, toEl, { label = "", tone = "" } = {}) {
    if (!fromEl || calm() || !document.body.animate) return;
    const from = fromEl.getBoundingClientRect();
    const w = Math.min(230, from.width * 0.68);
    const h = w * 0.66;
    const sx = from.left + from.width / 2 - w / 2;
    const sy = from.top + from.height / 2 - h / 2;

    let target = toEl?.getBoundingClientRect();
    const onScreen = target && target.bottom > 0 && target.top < innerHeight && target.width > 0;
    let ex;
    let ey;
    if (onScreen) {
      ex = target.left + target.width / 2 - w / 2;
      ey = target.top + target.height / 2 - h / 2;
    } else {
      // Target is scrolled out of view: send it off the nearest edge.
      ex = innerWidth / 2 - w / 2 + (Math.random() * 120 - 60);
      ey = target && target.top >= innerHeight ? innerHeight + h : -h * 2;
    }

    const card = document.createElement("div");
    card.className = `c3d-flyer ${tone}`;
    card.style.width = `${w}px`;
    card.style.height = `${h}px`;
    card.innerHTML = `<span class="c3d-flyer-face">${label}</span><span class="c3d-flyer-back"><span class="c3d-back-mark">Ìtàn</span></span>`;
    document.body.append(card);

    const dx = ex - sx;
    const dy = ey - sy;
    const arc = -Math.max(140, Math.abs(dx) * 0.4 + Math.abs(dy) * 0.25 + 60);
    const spin = dx >= 0 ? 1 : -1;
    const at = (t, rx, ry, rz, s, z) =>
      `translate(${sx + dx * t}px, ${sy + dy * t + arc * 4 * t * (1 - t)}px) ${PERSPECTIVE} translateZ(${z}px) rotateX(${rx}deg) rotateY(${ry}deg) rotateZ(${rz}deg) scale(${s})`;
    // Only transform is animated: animating opacity would flatten the 3D and
    // show the card's face mirrored mid-spin instead of its back.
    const anim = card.animate([
      { transform: at(0, 0, 0, 0, 1, 0) },
      { transform: at(0.12, -25, 40 * spin, -6 * spin, 1.08, 80), offset: 0.12 },
      { transform: at(0.5, -10, 200 * spin, 8 * spin, 0.9, 120), offset: 0.5 },
      { transform: at(0.9, 10, 350 * spin, 0, onScreen ? 0.45 : 0.7, 20), offset: 0.9 },
      { transform: at(1, 0, 360 * spin, 0, onScreen ? 0.25 : 0.6, 0) },
    ], { duration: 1150, easing: "cubic-bezier(.35,.1,.3,1)", fill: "forwards" });
    const done = () => {
      card.remove();
      if (onScreen && toEl.animate) {
        toEl.animate([{ transform: "scale(1)" }, { transform: "scale(1.14) rotate(-3deg)" }, { transform: "scale(1)" }],
          { duration: 380, easing: "ease-out" });
      }
    };
    anim.finished.then(done, done);
    setTimeout(() => card.remove(), 1700);
  }

  // Hold the card up to the light and turn it over: used when investigating.
  function inspect(el) {
    if (!canAnimate(el)) return;
    el.animate([
      { transform: `${PERSPECTIVE} rotateY(0deg)` },
      { transform: `${PERSPECTIVE} translateZ(60px) rotateX(8deg) rotateY(-25deg)`, offset: 0.25 },
      { transform: `${PERSPECTIVE} translateZ(60px) rotateX(8deg) rotateY(25deg)`, offset: 0.6 },
      { transform: `${PERSPECTIVE} rotateY(0deg)` },
    ], { duration: 900, easing: "ease-in-out" });
  }

  // A sharp slap onto the table: a new ballot, a locked-in move.
  function slam(el) {
    if (!canAnimate(el)) return;
    el.animate([
      { transform: `${PERSPECTIVE} translateZ(90px) rotateX(25deg)`, opacity: 0.4 },
      { transform: `${PERSPECTIVE} translateZ(0) rotateX(-4deg)`, opacity: 1, offset: 0.7 },
      { transform: `${PERSPECTIVE} rotateX(0)` },
    ], { duration: 420, easing: "cubic-bezier(.5,0,.6,1.4)" });
  }

  // ---------- Tilt: cards lean toward your finger or mouse ----------

  const TILTABLE = ".rumor:not([open]), .tv-rumor, .identity, .reveal-list li, .result-row, .award";
  const hover = window.matchMedia("(hover: hover) and (pointer: fine)");
  let tilted = null;

  function lean(el, event, strength) {
    const r = el.getBoundingClientRect();
    const x = (event.clientX - r.left) / r.width - 0.5;
    const y = (event.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--rx", `${(-y * strength).toFixed(2)}deg`);
    el.style.setProperty("--ry", `${(x * strength).toFixed(2)}deg`);
    el.style.setProperty("--gx", `${((x + 0.5) * 100).toFixed(1)}%`);
    el.style.setProperty("--gy", `${((y + 0.5) * 100).toFixed(1)}%`);
    el.classList.add("c3d-tilting");
  }
  function release(el) {
    if (!el) return;
    el.classList.remove("c3d-tilting", "c3d-pressed");
    el.style.removeProperty("--rx");
    el.style.removeProperty("--ry");
  }

  if (!calm()) {
    document.addEventListener("pointermove", event => {
      if (!hover.matches || event.pointerType !== "mouse") return;
      const el = event.target.closest?.(TILTABLE);
      if (el !== tilted) release(tilted);
      tilted = el;
      if (el) lean(el, event, 7);
    }, { passive: true });
    document.addEventListener("pointerdown", event => {
      if (event.pointerType === "mouse") return;
      const el = event.target.closest?.(TILTABLE);
      if (!el || event.target.closest("button, input, select, label, a")) return;
      release(tilted);
      tilted = el;
      lean(el, event, 10);
      el.classList.add("c3d-pressed");
    }, { passive: true });
    const letGo = () => { release(tilted); tilted = null; };
    ["pointerup", "pointercancel"].forEach(type => document.addEventListener(type, event => {
      if (event.pointerType !== "mouse") letGo();
    }, { passive: true }));
    document.addEventListener("pointerleave", letGo);
    document.addEventListener("scroll", letGo, { passive: true, capture: true });
  }

  return { flipIn, deal, fly, inspect, slam };
})();
