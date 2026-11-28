(() => {
  const picker = document.getElementById("gender-picker");
  if (!picker) return;

  const options = [...document.querySelectorAll(".character-option")];
  const filters = [...picker.querySelectorAll("a")];
  const form = document.getElementById("join-form");
  const heading = document.getElementById("roster-heading");
  const count = document.getElementById("roster-count");
  const initials = document.getElementById("seat-initials");
  const name = document.getElementById("seat-name");
  const description = document.getElementById("seat-details");
  const join = document.getElementById("join-button");
  const joinLabel = document.getElementById("join-label");
  const photo = document.getElementById("photo");
  const preview = document.getElementById("photo-preview");
  const seatPortrait = document.getElementById("seat-portrait");
  let previewUrl;

  function renderSelection() {
    const selected = options.find(option => option.querySelector("input").checked);
    join.disabled = !selected;
    joinLabel.textContent = selected ? "Join the lobby" : "Choose a character to join";
    name.textContent = selected?.querySelector(".character-label strong").textContent || "Choose a character";
    description.textContent = selected?.querySelector(".character-label span").textContent || "Your private card opens after you join.";
    initials.textContent = selected?.querySelector(".avatar").textContent || "?";
    showSeatFace();
  }

  // Your own photo wins; otherwise show the character's portrait, then initials.
  function showSeatFace() {
    const selected = options.find(option => option.querySelector("input").checked);
    const portrait = selected?.querySelector("img.portrait")?.src;
    const ownPhoto = !preview.hidden;
    seatPortrait.hidden = ownPhoto || !portrait;
    if (portrait) seatPortrait.src = portrait;
    initials.hidden = ownPhoto || Boolean(portrait);
  }

  function filterRoster(gender) {
    for (const link of filters) {
      if (link.dataset.gender === gender) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    for (const option of options) {
      option.hidden = option.dataset.gender !== gender;
      if (option.hidden) option.querySelector("input").checked = false;
    }
    const available = options.filter(option => !option.hidden && !option.querySelector("input").disabled).length;
    count.textContent = `${available} available`;
    heading.textContent = gender === "female" ? "Female characters" : "Male characters";
    form.hidden = false;
    renderSelection();
  }

  const active = filters.find(link => link.hasAttribute("aria-current"));
  if (active) filterRoster(active.dataset.gender);
  filters.forEach(link => link.addEventListener("click", event => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    event.preventDefault();
    filterRoster(link.dataset.gender);
    history.replaceState(null, "", link.href);
  }));
  document.getElementById("character-grid").addEventListener("change", renderSelection);
  form.addEventListener("submit", () => {
    join.disabled = true;
    joinLabel.textContent = "Joining…";
  });
  window.addEventListener("pageshow", renderSelection);
  // ---------- Photo zoom and framing ----------
  const cropper = document.getElementById("cropper");
  const frame = document.getElementById("crop-frame");
  const cropImage = document.getElementById("crop-image");
  const zoomInput = document.getElementById("crop-zoom");
  const OUTPUT_SIZE = 640;
  const crop = { image: null, zoom: 1, x: 0, y: 0 };
  const pointers = new Map();
  let pinchStart;
  let previewTimer;

  function layout() {
    const size = frame.clientWidth;
    const { naturalWidth: w, naturalHeight: h } = crop.image;
    const scale = (size / Math.min(w, h)) * crop.zoom;
    const width = w * scale;
    const height = h * scale;
    crop.x = Math.max(-(width - size) / 2, Math.min((width - size) / 2, crop.x));
    crop.y = Math.max(-(height - size) / 2, Math.min((height - size) / 2, crop.y));
    return { size, scale, left: size / 2 + crop.x - width / 2, top: size / 2 + crop.y - height / 2, width, height };
  }

  function draw() {
    if (!crop.image) return;
    const box = layout();
    cropImage.style.width = `${box.width}px`;
    cropImage.style.height = `${box.height}px`;
    cropImage.style.transform = `translate(${box.left}px, ${box.top}px)`;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => { preview.src = croppedCanvas(120).toDataURL("image/jpeg", 0.85); }, 60);
  }

  function setZoom(next) {
    const zoom = Math.max(1, Math.min(5, next));
    crop.x *= zoom / crop.zoom;  // keep the same spot in the middle of the frame
    crop.y *= zoom / crop.zoom;
    crop.zoom = zoom;
    zoomInput.value = zoom;
    draw();
  }

  function croppedCanvas(size) {
    const box = layout();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d");
    context.imageSmoothingQuality = "high";
    context.drawImage(crop.image, -box.left / box.scale, -box.top / box.scale,
      box.size / box.scale, box.size / box.scale, 0, 0, size, size);
    return canvas;
  }

  function clearPhoto() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
    crop.image = null;
    photo.value = "";
    cropper.hidden = true;
    preview.hidden = true;
    preview.removeAttribute("src");
    showSeatFace();
  }

  photo.addEventListener("change", () => {
    const file = photo.files[0];
    if (!file?.type.startsWith("image/")) return clearPhoto();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      Object.assign(crop, { image, zoom: 1, x: 0, y: 0 });
      zoomInput.value = 1;
      cropImage.src = previewUrl;
      cropper.hidden = false;
      preview.hidden = false;
      showSeatFace();
      draw();
    };
    image.onerror = clearPhoto;
    image.src = previewUrl;
  });

  document.getElementById("crop-remove").addEventListener("click", clearPhoto);
  zoomInput.addEventListener("input", () => setZoom(Number(zoomInput.value)));
  frame.addEventListener("wheel", event => {
    event.preventDefault();
    setZoom(crop.zoom * Math.exp(-event.deltaY / 400));
  }, { passive: false });

  frame.addEventListener("pointerdown", event => {
    frame.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchStart = { distance: Math.hypot(a.x - b.x, a.y - b.y), zoom: crop.zoom };
    }
  });
  frame.addEventListener("pointermove", event => {
    const last = pointers.get(event.pointerId);
    if (!last) return;
    const current = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, current);
    if (pointers.size === 2 && pinchStart) {
      const [a, b] = [...pointers.values()];
      setZoom(pinchStart.zoom * Math.hypot(a.x - b.x, a.y - b.y) / pinchStart.distance);
    } else if (pointers.size === 1) {
      crop.x += current.x - last.x;
      crop.y += current.y - last.y;
      draw();
    }
  });
  const release = event => {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinchStart = undefined;
  };
  frame.addEventListener("pointerup", release);
  frame.addEventListener("pointercancel", release);
  frame.addEventListener("keydown", event => {
    const step = { ArrowLeft: [10, 0], ArrowRight: [-10, 0], ArrowUp: [0, 10], ArrowDown: [0, -10] }[event.key];
    if (step) { event.preventDefault(); crop.x += step[0]; crop.y += step[1]; draw(); }
    if (event.key === "+" || event.key === "=") setZoom(crop.zoom + 0.2);
    if (event.key === "-") setZoom(crop.zoom - 0.2);
  });
  frame.tabIndex = 0;
  window.addEventListener("resize", draw);

  // Upload the framed square instead of the original file.
  form.addEventListener("submit", event => {
    if (!crop.image || form.dataset.cropped) return;
    event.preventDefault();
    croppedCanvas(OUTPUT_SIZE).toBlob(blob => {
      try {
        const transfer = new DataTransfer();
        transfer.items.add(new File([blob], "photo.jpg", { type: "image/jpeg" }));
        photo.files = transfer.files;
      } catch {
        // Older browsers can't swap the file; the original photo uploads instead.
      }
      form.dataset.cropped = "true";
      form.requestSubmit ? form.requestSubmit() : form.submit();
    }, "image/jpeg", 0.9);
  });
})();
