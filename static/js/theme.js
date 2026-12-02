// Light / dark theme. Follows the phone's setting until someone taps the toggle,
// then remembers their choice on this device. Loaded in <head> so there is no flash.
(() => {
  const KEY = "itan-theme";
  const root = document.documentElement;
  const system = window.matchMedia("(prefers-color-scheme: dark)");

  function stored() {
    try { return localStorage.getItem(KEY); } catch { return null; }
  }
  function current() {
    return stored() || (system.matches ? "dark" : "light");
  }
  let apply = function (theme) {
    root.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === "dark" ? "#0c0e1d" : "#1c2350";
    const button = document.getElementById("theme-toggle");
    if (button) {
      const next = theme === "dark" ? "light" : "dark";
      button.setAttribute("aria-label", `Switch to ${next} mode`);
      button.title = `Switch to ${next} mode`;
      button.dataset.mode = theme;
    }
  };

  // ---------- Colour look: one quick question, then the game dresses to match ----------
  const LOOK_KEY = "itan-look";
  const LOOKS = [
    { id: "green", name: "Green", cloth: "Aṣọ-Ọlọ́nà stripes", meta: "#17402a" },
    { id: "gold", name: "Gold", cloth: "Agbada embroidery", meta: "#12142b" },
    { id: "orange", name: "Orange", cloth: "Iro & Oja wrapper", meta: "#8e2f12" },
    { id: "blue", name: "Blue", cloth: "Adire indigo", meta: "#1b2a6b" },
  ];

  function storedLook() {
    try { return localStorage.getItem(LOOK_KEY); } catch { return null; }
  }
  function applyLook(id) {
    const look = LOOKS.find(item => item.id === id);
    if (look) root.dataset.look = look.id;
    else delete root.dataset.look;
    apply(current());
    document.querySelectorAll(".look-option").forEach(option =>
      option.setAttribute("aria-pressed", String(option.dataset.look === root.dataset.look)));
  }

  const baseApply = apply;
  apply = theme => {
    baseApply(theme);
    const look = LOOKS.find(item => item.id === root.dataset.look);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && look) meta.content = look.meta;
  };

  applyLook(storedLook());
  system.addEventListener?.("change", () => { if (!stored()) apply(current()); });

  function lookPicker() {
    let dialog = document.getElementById("look-picker");
    if (dialog) return dialog;
    dialog = document.createElement("dialog");
    dialog.id = "look-picker";
    dialog.className = "guide look-picker";
    dialog.setAttribute("aria-labelledby", "look-title");
    dialog.innerHTML = `
      <p class="look-kicker">Quick question</p>
      <h2 id="look-title">What’s your favourite colour?</h2>
      <p class="look-note">We’ll dress the game in it. Change it any time with the colour dot at the top.</p>
      <div class="look-options">
        ${LOOKS.map(look => `
          <button type="button" class="look-option" data-look="${look.id}" aria-pressed="${look.id === root.dataset.look}">
            <span class="look-swatch look-${look.id}" aria-hidden="true"></span>
            <strong>${look.name}</strong>
            <small>${look.cloth}</small>
          </button>`).join("")}
      </div>
      <form method="dialog" class="confirm-actions"><button class="secondary" type="submit">Not now</button></form>`;
    dialog.addEventListener("click", event => {
      const option = event.target.closest(".look-option");
      if (option) {
        try { localStorage.setItem(LOOK_KEY, option.dataset.look); } catch { /* private mode */ }
        applyLook(option.dataset.look);
        dialog.close();
      } else if (event.target === dialog) {
        dialog.close();
      }
    });
    // Closing without a pick (Not now, Esc) keeps today's look and stops asking.
    dialog.addEventListener("close", () => {
      if (!storedLook()) { try { localStorage.setItem(LOOK_KEY, "default"); } catch { /* fine */ } }
    });
    document.body.append(dialog);
    return dialog;
  }

  document.addEventListener("DOMContentLoaded", () => {
    const bar = document.querySelector(".topbar");
    if (!bar || document.getElementById("theme-toggle")) return;
    const button = document.createElement("button");
    button.id = "theme-toggle";
    button.type = "button";
    button.className = "theme-toggle";
    button.innerHTML = '<span class="sun" aria-hidden="true"></span>';
    button.onclick = () => {
      const next = current() === "dark" ? "light" : "dark";
      try { localStorage.setItem(KEY, next); } catch { /* private mode: just this page */ }
      apply(next);
    };
    const lookButton = document.createElement("button");
    lookButton.id = "look-button";
    lookButton.type = "button";
    lookButton.className = "theme-toggle look-button";
    lookButton.setAttribute("aria-label", "Change colour");
    lookButton.title = "Change colour";
    lookButton.innerHTML = '<span class="look-dot" aria-hidden="true"></span>';
    lookButton.onclick = () => lookPicker().showModal();
    const toolbar = bar.querySelector(".toolbar");
    if (toolbar) toolbar.prepend(lookButton, button);
    else bar.lastElementChild ? bar.insertBefore(button, bar.lastElementChild) : bar.append(button);
    if (!toolbar) button.before(lookButton);
    apply(current());
    // Ask once, on phones and laptops, but never on the shared TV screen.
    if (!storedLook() && !document.body.classList.contains("tv")) lookPicker().showModal();
  });
})();
