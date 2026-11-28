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
  function apply(theme) {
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
  }

  apply(current());
  system.addEventListener?.("change", () => { if (!stored()) apply(current()); });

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
    const toolbar = bar.querySelector(".toolbar");
    if (toolbar) toolbar.prepend(button);
    else bar.lastElementChild ? bar.insertBefore(button, bar.lastElementChild) : bar.append(button);
    apply(current());
  });
})();
