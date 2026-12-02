// Waiting-room minigames. Three tiny canvas games that play with a tap on a
// phone or a mouse/keyboard on a computer. Nothing is sent to the server;
// best scores stay on this device.
(() => {
  const W = 360;
  const H = 480;
  const BEST_KEY = "itan-arcade-best";

  const GAMES = {
    glider: {
      name: "Gist Glider",
      blurb: "Flap a folded note through the hostel walls.",
      hint: "Tap, click, or press Space to flap.",
      make: glider,
    },
    catch: {
      name: "Catch the Gist",
      blurb: "Catch the juicy gist. Dodge the snakes.",
      hint: "Drag or move the mouse. On a keyboard, use ← and →.",
      make: catcher,
    },
    swat: {
      name: "Snake Swat",
      blurb: "Tap the snakes before they slither off. Spare your friends.",
      hint: "Tap or click the snakes. On a keyboard, keys 1–9 match the holes.",
      make: swatter,
    },
  };

  let dialog, canvas, ctx, menu, stage, bestLabel, hintLabel, titleLabel;
  let current = null;
  let game = null;
  let mode = "ready"; // ready | playing | over
  let overAt = 0;
  let raf = 0;
  let last = 0;
  let colors = {};

  // ---------- Helpers ----------

  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

  function bests() {
    try { return JSON.parse(localStorage.getItem(BEST_KEY)) || {}; } catch { return {}; }
  }
  function saveBest(id, score) {
    const all = bests();
    if (score <= (all[id] || 0)) return false;
    all[id] = score;
    try { localStorage.setItem(BEST_KEY, JSON.stringify(all)); } catch { /* private mode */ }
    return true;
  }

  function readColors() {
    const css = getComputedStyle(document.documentElement);
    const pick = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    colors = {
      bg: pick("--surface-raised", "#f1e7d6"),
      paper: pick("--paper", "#ffffff"),
      ink: pick("--ink", "#1b1510"),
      muted: pick("--muted", "#6d5f4e"),
      indigo: pick("--indigo", "#1c2350"),
      cream: pick("--cream", "#fbf4e6"),
      gold: pick("--gold", "#f2a91a"),
      clay: pick("--clay", "#cf5427"),
      palm: pick("--palm", "#0c7a4d"),
      line: pick("--line-strong", "#cdb894"),
      font: pick("--display", "system-ui, sans-serif"),
    };
  }

  function rounded(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function text(value, x, y, size, color, align = "center", weight = 800) {
    ctx.fillStyle = color;
    ctx.font = `${weight} ${size}px ${colors.font}`;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillText(value, x, y);
  }

  // A woven strip along the floor, in the current look's colours.
  function hem(y, height, offset = 0) {
    const stripes = [colors.gold, colors.clay, colors.cream, colors.palm, colors.indigo];
    const width = 12;
    for (let x = -width - (offset % (width * stripes.length)); x < W; x += width) {
      const index = Math.abs(Math.round((x + offset) / width)) % stripes.length;
      ctx.fillStyle = stripes[index];
      ctx.fillRect(x, y, width + 1, height);
    }
  }

  function snake(x, y, r, t = 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = colors.palm;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#0006";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, r * 0.15, r * 0.6, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.arc(-r * 0.35, -r * 0.25, r * 0.22, 0, Math.PI * 2);
    ctx.arc(r * 0.35, -r * 0.25, r * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#111";
    ctx.beginPath();
    ctx.arc(-r * 0.35, -r * 0.22, r * 0.1, 0, Math.PI * 2);
    ctx.arc(r * 0.35, -r * 0.22, r * 0.1, 0, Math.PI * 2);
    ctx.fill();
    // Flicking tongue
    const flick = Math.sin(t * 14) > 0 ? r * 0.45 : r * 0.2;
    ctx.strokeStyle = colors.clay;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, r * 0.75);
    ctx.lineTo(0, r * 0.75 + flick);
    ctx.lineTo(-r * 0.15, r * 0.75 + flick + 5);
    ctx.moveTo(0, r * 0.75 + flick);
    ctx.lineTo(r * 0.15, r * 0.75 + flick + 5);
    ctx.stroke();
    ctx.restore();
  }

  function bubble(x, y, w, h, fill) {
    rounded(x - w / 2, y - h / 2, w, h, h / 2.4);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - w * 0.15, y + h / 2 - 1);
    ctx.lineTo(x - w * 0.3, y + h / 2 + 8);
    ctx.lineTo(x, y + h / 2 - 1);
    ctx.fill();
    ctx.fillStyle = colors.ink;
    for (let i = -1; i <= 1; i += 1) {
      ctx.beginPath();
      ctx.arc(x + i * w * 0.2, y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ---------- Game 1: Gist Glider (one-button flyer) ----------

  function glider() {
    const GAP = 150;
    const WALL = 54;
    const SPEED = 150;
    const s = { x: 96, y: H / 2, vy: 0, walls: [], score: 0, over: false, t: 0, scroll: 0 };
    return {
      get score() { return s.score; },
      get over() { return s.over; },
      press() { s.vy = -330; },
      update(dt) {
        s.t += dt;
        s.scroll += SPEED * dt;
        s.vy = Math.min(s.vy + 1100 * dt, 520);
        s.y += s.vy * dt;
        const lastWall = s.walls[s.walls.length - 1];
        if (!lastWall || lastWall.x < W - 200) {
          s.walls.push({ x: W + 20, gap: 70 + Math.random() * (H - 140 - GAP - 40), passed: false });
        }
        for (const wall of s.walls) {
          wall.x -= SPEED * dt;
          if (!wall.passed && wall.x + WALL < s.x) { wall.passed = true; s.score += 1; }
          const inColumn = s.x + 13 > wall.x && s.x - 13 < wall.x + WALL;
          if (inColumn && (s.y - 10 < wall.gap || s.y + 10 > wall.gap + GAP)) s.over = true;
        }
        s.walls = s.walls.filter(wall => wall.x > -WALL - 10);
        if (s.y < 10) { s.y = 10; s.vy = 0; }
        if (s.y > H - 40) s.over = true;
      },
      draw(idle) {
        ctx.fillStyle = colors.bg;
        ctx.fillRect(0, 0, W, H);
        for (const wall of s.walls) {
          for (const [top, height] of [[0, wall.gap], [wall.gap + GAP, H - 30 - wall.gap - GAP]]) {
            ctx.fillStyle = colors.indigo;
            ctx.fillRect(wall.x, top, WALL, height);
            ctx.fillStyle = colors.cream;
            for (let wy = top + 12; wy < top + height - 14; wy += 26) {
              ctx.fillRect(wall.x + 10, wy, 12, 12);
              ctx.fillRect(wall.x + 32, wy, 12, 12);
            }
          }
        }
        hem(H - 30, 30, s.scroll);
        const y = idle ? H / 2 + Math.sin(performance.now() / 300) * 10 : s.y;
        ctx.save();
        ctx.translate(s.x, y);
        ctx.rotate(idle ? 0 : clamp(s.vy / 700, -0.5, 0.8));
        // A folded note with a wax seal
        ctx.fillStyle = colors.paper;
        ctx.strokeStyle = colors.ink;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-16, -10); ctx.lineTo(16, -10); ctx.lineTo(16, 10); ctx.lineTo(-16, 10); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-16, -10); ctx.lineTo(0, 2); ctx.lineTo(16, -10);
        ctx.stroke();
        ctx.fillStyle = colors.clay;
        ctx.beginPath(); ctx.arc(0, 3, 4, 0, Math.PI * 2); ctx.fill();
        const wing = Math.sin(performance.now() / 70) * 6;
        ctx.fillStyle = colors.gold;
        ctx.beginPath(); ctx.moveTo(-6, -10); ctx.lineTo(-18, -18 - wing); ctx.lineTo(4, -10); ctx.fill();
        ctx.restore();
      },
    };
  }

  // ---------- Game 2: Catch the Gist ----------

  function catcher() {
    const s = { x: W / 2, items: [], spawn: 0.4, score: 0, lives: 3, over: false, t: 0, left: false, right: false, hurt: 0 };
    return {
      get score() { return s.score; },
      get over() { return s.over; },
      press(x) { s.x = clamp(x, 34, W - 34); },
      move(x) { s.x = clamp(x, 34, W - 34); },
      key(direction, down) { s[direction] = down; },
      update(dt) {
        s.t += dt;
        s.hurt = Math.max(0, s.hurt - dt);
        if (s.left) s.x -= 340 * dt;
        if (s.right) s.x += 340 * dt;
        s.x = clamp(s.x, 34, W - 34);
        s.spawn -= dt;
        if (s.spawn <= 0) {
          s.spawn = Math.max(0.38, 0.95 - s.t * 0.012);
          s.items.push({ x: 24 + Math.random() * (W - 48), y: -24, vy: 130 + Math.random() * 60 + s.t * 3, snake: Math.random() < 0.32 });
        }
        for (const item of s.items) {
          item.y += item.vy * dt;
          if (!item.done && item.y > H - 92 && item.y < H - 56 && Math.abs(item.x - s.x) < 42) {
            item.done = true;
            if (item.snake) { s.lives -= 1; s.hurt = 0.4; } else s.score += 1;
          }
          if (!item.done && item.y > H - 20) {
            item.done = true;
            if (!item.snake) { s.lives -= 1; s.hurt = 0.4; }
          }
        }
        s.items = s.items.filter(item => !item.done);
        if (s.lives <= 0) s.over = true;
      },
      draw() {
        ctx.fillStyle = s.hurt > 0 ? colors.clay : colors.bg;
        ctx.globalAlpha = s.hurt > 0 ? 0.35 : 1;
        ctx.fillRect(0, 0, W, H);
        ctx.globalAlpha = 1;
        if (s.hurt > 0) { ctx.fillStyle = colors.bg; ctx.globalAlpha = 0.65; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
        for (const item of s.items) {
          if (item.snake) snake(item.x, item.y, 16, s.t + item.x);
          else bubble(item.x, item.y, 46, 30, colors.gold);
        }
        hem(H - 24, 24, 0);
        // The player's phone, ready to receive gist
        rounded(s.x - 34, H - 80, 68, 50, 12);
        ctx.fillStyle = colors.ink;
        ctx.fill();
        rounded(s.x - 28, H - 74, 56, 30, 6);
        ctx.fillStyle = colors.paper;
        ctx.fill();
        for (let i = 0; i < 3; i += 1) {
          text(i < s.lives ? "♥" : "♡", W - 22 - i * 22, 22, 20, colors.clay, "center", 700);
        }
      },
    };
  }

  // ---------- Game 3: Snake Swat (whack-a-mole) ----------

  function swatter() {
    const ROUND = 30;
    const holes = [];
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        holes.push({ x: 70 + col * 110, y: 150 + row * 110, kind: null, until: 0, hit: 0 });
      }
    }
    const s = { time: ROUND, next: 0.5, score: 0, over: false, t: 0, flash: 0 };
    function whack(hole) {
      if (!hole || !hole.kind) return;
      if (hole.kind === "snake") s.score += 1;
      else { s.score = Math.max(0, s.score - 2); s.flash = 0.35; }
      hole.hit = 0.25;
      hole.kind = null;
    }
    return {
      get score() { return s.score; },
      get over() { return s.over; },
      press(x, y) {
        whack(holes.find(hole => Math.hypot(hole.x - x, hole.y - y) < 48));
      },
      digit(number) {
        // Keys laid out like a phone keypad: 1 2 3 on the top row.
        whack(holes[number - 1]);
      },
      update(dt) {
        s.t += dt;
        s.time -= dt;
        s.flash = Math.max(0, s.flash - dt);
        const progress = 1 - Math.max(0, s.time) / ROUND;
        for (const hole of holes) {
          hole.hit = Math.max(0, hole.hit - dt);
          if (hole.kind && s.t > hole.until) hole.kind = null;
        }
        s.next -= dt;
        if (s.next <= 0) {
          s.next = 0.55 + Math.random() * 0.4 - progress * 0.3;
          const empty = holes.filter(hole => !hole.kind);
          const hole = empty[Math.floor(Math.random() * empty.length)];
          if (hole) {
            hole.kind = Math.random() < 0.72 ? "snake" : "friend";
            hole.until = s.t + 1.2 - progress * 0.55;
          }
        }
        if (s.time <= 0) { s.time = 0; s.over = true; }
      },
      draw() {
        ctx.fillStyle = colors.bg;
        ctx.fillRect(0, 0, W, H);
        if (s.flash > 0) { ctx.fillStyle = colors.clay; ctx.globalAlpha = s.flash; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
        text(`${Math.ceil(s.time)}s`, W - 20, 22, 18, colors.muted, "right", 800);
        holes.forEach((hole, index) => {
          ctx.fillStyle = colors.indigo;
          ctx.beginPath();
          ctx.ellipse(hole.x, hole.y + 22, 44, 16, 0, 0, Math.PI * 2);
          ctx.fill();
          if (hole.kind === "snake") snake(hole.x, hole.y, 28, s.t + index);
          if (hole.kind === "friend") {
            ctx.fillStyle = colors.gold;
            ctx.beginPath(); ctx.arc(hole.x, hole.y, 28, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = colors.ink;
            ctx.beginPath();
            ctx.arc(hole.x - 9, hole.y - 6, 3.5, 0, Math.PI * 2);
            ctx.arc(hole.x + 9, hole.y - 6, 3.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = colors.ink;
            ctx.lineWidth = 3;
            ctx.beginPath(); ctx.arc(hole.x, hole.y + 4, 11, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
          }
          if (hole.hit > 0) text("✶", hole.x, hole.y - 6, 40 + hole.hit * 40, colors.clay, "center", 400);
          text(String(index + 1), hole.x + 40, hole.y + 34, 11, colors.muted, "center", 700);
        });
        hem(H - 18, 18, 0);
      },
    };
  }

  // ---------- Shell: menu, canvas sizing, loop and input ----------

  function build() {
    dialog = document.createElement("dialog");
    dialog.id = "arcade";
    dialog.className = "guide arcade";
    dialog.setAttribute("aria-labelledby", "arcade-title");
    dialog.innerHTML = `
      <div class="panel-heading">
        <h2 id="arcade-title">Minigames</h2>
        <form method="dialog"><button class="secondary" type="submit">Close</button></form>
      </div>
      <div class="arcade-menu">
        <p class="muted">Kill time until the host starts. The game will close this when it begins.</p>
        <div class="arcade-picks">
          ${Object.entries(GAMES).map(([id, item]) => `
            <button type="button" class="arcade-pick" data-game="${id}">
              <span class="arcade-art arcade-art-${id}" aria-hidden="true"></span>
              <strong>${item.name}</strong>
              <small>${item.blurb}</small>
              <small class="arcade-best-line" data-best="${id}"></small>
            </button>`).join("")}
        </div>
      </div>
      <div class="arcade-stage" hidden>
        <div class="arcade-bar">
          <button type="button" class="secondary arcade-back">← All games</button>
          <strong class="arcade-title"></strong>
          <span class="arcade-best muted"></span>
        </div>
        <canvas class="arcade-canvas" tabindex="0"></canvas>
        <p class="arcade-hint muted"></p>
      </div>`;
    document.body.append(dialog);
    menu = dialog.querySelector(".arcade-menu");
    stage = dialog.querySelector(".arcade-stage");
    canvas = dialog.querySelector(".arcade-canvas");
    ctx = canvas.getContext("2d");
    bestLabel = dialog.querySelector(".arcade-best");
    hintLabel = dialog.querySelector(".arcade-hint");
    titleLabel = dialog.querySelector(".arcade-title");

    dialog.querySelector(".arcade-picks").addEventListener("click", event => {
      const pick = event.target.closest("[data-game]");
      if (pick) start(pick.dataset.game);
    });
    dialog.querySelector(".arcade-back").addEventListener("click", showMenu);
    dialog.addEventListener("close", stop);

    const point = event => {
      const box = canvas.getBoundingClientRect();
      return [(event.clientX - box.left) / box.width * W, (event.clientY - box.top) / box.height * H];
    };
    canvas.addEventListener("pointerdown", event => {
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      const [x, y] = point(event);
      press(x, y);
    });
    canvas.addEventListener("pointermove", event => {
      if (mode !== "playing" || !game.move) return;
      if (event.pointerType !== "mouse" && !event.buttons) return;
      game.move(point(event)[0]);
    });
    dialog.addEventListener("keydown", event => {
      if (stage.hidden || event.target.closest("button")) return;
      if (event.key === " " || event.key === "Enter" || event.key === "ArrowUp") {
        event.preventDefault();
        press(W / 2, H / 2);
      } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && game?.key) {
        event.preventDefault();
        if (mode === "ready") press(W / 2, H / 2);
        game.key(event.key === "ArrowLeft" ? "left" : "right", true);
      } else if (/^[1-9]$/.test(event.key) && game?.digit) {
        event.preventDefault();
        if (mode !== "playing") press(-100, -100);
        else game.digit(Number(event.key));
      }
    });
    dialog.addEventListener("keyup", event => {
      if (game?.key && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        game.key(event.key === "ArrowLeft" ? "left" : "right", false);
      }
    });
    window.addEventListener("resize", size);
  }

  function press(x, y) {
    if (!game) return;
    if (mode === "ready") {
      mode = "playing";
      last = performance.now();
      game.press?.(x, y);
    } else if (mode === "playing") {
      game.press?.(x, y);
    } else if (performance.now() - overAt > 600) {
      // A short pause so a frantic last tap doesn't restart straight away.
      start(current);
    }
  }

  function size() {
    if (!canvas || stage.hidden) return;
    const box = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(box.width * ratio);
    canvas.height = Math.round(box.height * ratio);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
  }

  function showMenu() {
    stop();
    stage.hidden = true;
    menu.hidden = false;
    const all = bests();
    dialog.querySelectorAll("[data-best]").forEach(line => {
      const best = all[line.dataset.best];
      line.textContent = best ? `Your best: ${best}` : "";
    });
  }

  function start(id) {
    stop();
    readColors();
    current = id;
    game = GAMES[id].make();
    mode = "ready";
    menu.hidden = true;
    stage.hidden = false;
    titleLabel.textContent = GAMES[id].name;
    hintLabel.textContent = GAMES[id].hint;
    canvas.setAttribute("aria-label", `${GAMES[id].name}. ${GAMES[id].hint}`);
    bestLabel.textContent = bests()[id] ? `Best ${bests()[id]}` : "";
    size();
    canvas.focus({ preventScroll: true });
    last = performance.now();
    raf = requestAnimationFrame(loop);
  }

  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  function loop(now) {
    const dt = Math.min(0.033, (now - last) / 1000);
    last = now;
    if (mode === "playing") {
      game.update(dt);
      if (game.over) {
        mode = "over";
        overAt = now;
        const record = saveBest(current, game.score);
        bestLabel.textContent = `Best ${bests()[current] || 0}`;
        game.record = record;
      }
    }
    game.draw(mode === "ready");
    if (mode !== "ready" || current !== "glider") text(String(game.score), W / 2, 34, 30, colors.ink);
    if (mode === "ready") overlay(GAMES[current].name, "Tap to start");
    if (mode === "over") overlay(game.record ? "New best!" : "Game over", `Score ${game.score} · Tap to play again`);
    raf = requestAnimationFrame(loop);
  }

  function overlay(title, detail) {
    ctx.fillStyle = colors.ink;
    ctx.globalAlpha = 0.55;
    ctx.fillRect(0, H / 2 - 62, W, 124);
    ctx.globalAlpha = 1;
    text(title, W / 2, H / 2 - 18, 30, colors.cream);
    text(detail, W / 2, H / 2 + 24, 15, colors.cream, "center", 600);
  }

  window.ItanArcade = {
    open() {
      if (!dialog) build();
      showMenu();
      if (!dialog.open) dialog.showModal();
    },
    close() {
      if (dialog?.open) dialog.close();
    },
  };
})();
