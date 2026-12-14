/* Meldrift Setup / Uninstaller frontend.
   Plain DOM and the Tauri command bridge: no bundler, no network. */

const $ = (id) => document.getElementById(id);

const invoke = (command, args = {}) => {
  const internals = window.__TAURI_INTERNALS__;
  if (!internals || typeof internals.invoke !== "function") {
    return Promise.reject(new Error("The setup bridge is not available."));
  }
  return internals.invoke(command, args);
};

/* ------------------------------ UI sound ------------------------------ */

let audioCtx = null;

function tone(freq, durMs, type = "sine", vol = 0.05, glideTo = null) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, now + durMs / 1000);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durMs / 1000);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + durMs / 1000 + 0.02);
  } catch {
    /* Sound is optional. */
  }
}

function chime() {
  tone(523.25, 110, "sine", 0.05);
  setTimeout(() => tone(783.99, 150, "sine", 0.05), 90);
}

/* ------------------------------ Helpers ------------------------------ */

const state = {
  ctx: null,
  phase: "idle",
  timer: null,
  lastBytes: 0,
  lastAt: 0,
  rate: 0,
};

const fmtMB = (bytes) => (Number(bytes || 0) / 1048576).toFixed(1);

const isChecked = (id) => $(id).dataset.checked === "true";

function setChecked(id, checked) {
  const row = $(id);
  row.dataset.checked = checked ? "true" : "false";
  row.setAttribute("aria-checked", checked ? "true" : "false");
}

function makeButton(label, className, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `btn ${className}`.trim();
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

function setFill(id, percent) {
  $(id).style.width = `${Math.max(0, Math.min(100, percent))}%`;
}

function setDot(id, kind) {
  const dot = $(id);
  dot.className = "dot";
  if (kind === "coral") dot.classList.add("dot--coral");
  if (kind === "muted") dot.classList.add("dot--muted");
}

function stepStates(activeStep, done) {
  document.querySelectorAll("#steps .step").forEach((step, index) => {
    const number = index + 1;
    let value = "pending";
    if (done) value = "done";
    else if (number < activeStep) value = "done";
    else if (number === activeStep) value = "active";
    step.dataset.state = value;
    step.querySelector(".step__num").textContent = value === "done" ? "✓" : String(number);
  });
}

/* ------------------------------ Setup ------------------------------ */

function renderSetup() {
  const ctx = state.ctx;
  const updating = ctx.mode === "update";

  $("setupTitle").textContent = updating ? "Update Meldrift" : "Install Meldrift";
  if (updating) {
    const from = ctx.installedVersion ? `v${ctx.installedVersion}` : "an earlier version";
    $("setupSub").textContent = ctx.sameVersion
      ? `Meldrift v${ctx.version} is already installed. Running setup again repairs or reinstalls it. Your profile, rooms and SQLite history stay in place.`
      : `${from} → v${ctx.version}. Your profile, rooms and SQLite history stay in place.`;
    $("updatePill").hidden = false;
    $("updatePill").textContent = ctx.sameVersion
      ? `Repair v${ctx.version}`
      : `${ctx.installedVersion ? `v${ctx.installedVersion}` : "Installed"} → v${ctx.version}`;
    $("step2Label").textContent = "Updating Runtime & Sidecar";
    $("workspaceNote").hidden = false;
  }

  const signed = $("signedPill");
  signed.className = ctx.signed ? "pill pill--teal" : "pill";
  signed.textContent = ctx.signed ? "✓ Signed Build" : "Local Build";

  $("requiredSize").textContent = `${fmtMB(ctx.requiredBytes)} MB required`;
  $("installDir").value = ctx.installDir;

  const webview = $("webviewState");
  webview.textContent = ctx.webview2 ? "● Verified Ready" : "● Not detected";
  webview.dataset.bad = ctx.webview2 ? "false" : "true";

  const sidecar = $("sidecarState");
  sidecar.textContent = ctx.hasPayload ? "● Bundled (127.0.0.1)" : "● Missing from build";
  sidecar.dataset.bad = ctx.hasPayload ? "false" : "true";

  setChecked("desktopOpt", updating ? ctx.desktopShortcut : true);
  setChecked("startMenuOpt", updating ? ctx.startMenuShortcut : true);

  if (!ctx.hasPayload) {
    $("setupStatus").textContent =
      "This build has no installer payload. Build it with `bun run installer:build`.";
    $("setupMeta").textContent = "Payload missing";
  } else {
    $("setupStatus").textContent = updating ? "Ready to update Meldrift." : "Ready to install Meldrift.";
    $("setupMeta").textContent = "Awaiting confirmation";
  }
  setFill("setupFill", 0);
  stepStates(1, false);
  renderSetupActions();
}

function renderSetupActions() {
  const box = $("setupActions");
  box.innerHTML = "";
  const updating = state.ctx.mode === "update";

  if (state.phase === "idle") {
    const primary = makeButton(
      updating ? "Update Meldrift" : "Install Meldrift",
      "btn--primary",
      () => void startInstall(),
    );
    primary.disabled = !state.ctx.hasPayload;
    box.append(primary, makeButton("Cancel", "btn--ghost", () => void requestClose()));
  } else if (state.phase === "running") {
    box.append(
      makeButton("Run in Background", "", () => {
        tone(520, 70, "sine", 0.04);
        invoke("hide_to_background").catch(() => {});
      }),
    );
  } else if (state.phase === "done") {
    box.append(
      makeButton("Launch Meldrift", "btn--primary", () => {
        invoke("launch_and_exit").catch(() => {});
      }),
      makeButton("Finish", "btn--ghost", () => invoke("finish_close").catch(() => {})),
    );
  } else {
    box.append(makeButton("Close", "", () => invoke("win_close").catch(() => {})));
  }
}

function applySetupProgress(progress) {
  const total = progress.totalBytes || state.ctx.requiredBytes || 0;
  const done = progress.doneBytes || 0;
  const percent = total > 0 ? (done / total) * 100 : 0;

  stepStates(progress.step || 1, progress.phase === "done");

  if (progress.label) $("setupStatus").textContent = progress.label;
  if (progress.phase === "error") {
    $("setupStatus").textContent = progress.error || "The install failed.";
    $("setupMeta").textContent = "Failed";
    setDot("setupDot", "coral");
    return;
  }

  setDot("setupDot", progress.phase === "done" ? "muted" : "teal");
  setFill("setupFill", progress.phase === "done" ? 100 : percent);

  if (progress.phase === "done") {
    $("setupMeta").textContent = `100% · ${fmtMB(total)} / ${fmtMB(total)} MB · Complete`;
    return;
  }

  const now = Date.now();
  if (state.lastAt > 0 && now > state.lastAt) {
    const sample = ((done - state.lastBytes) * 1000) / (now - state.lastAt);
    state.rate = state.rate > 0 ? state.rate * 0.6 + sample * 0.4 : sample;
  }
  state.lastBytes = done;
  state.lastAt = now;

  let meta = `${Math.round(percent)}% · ${fmtMB(done)} / ${fmtMB(total)} MB`;
  if (state.rate > 0 && done < total) {
    const remaining = Math.max(1, Math.round((total - done) / state.rate));
    meta += ` · ~${remaining}s remaining`;
  }
  $("setupMeta").textContent = meta;
}

async function startInstall() {
  const dir = $("installDir").value.trim();
  if (!dir) {
    $("setupStatus").textContent = "Choose an install folder.";
    $("setupMeta").textContent = "Not started";
    return;
  }
  state.phase = "running";
  state.lastBytes = 0;
  state.lastAt = 0;
  state.rate = 0;
  renderSetupActions();
  applySetupProgress({
    phase: "running",
    step: 1,
    label: state.ctx.mode === "update" ? "Preparing the update…" : "Preparing the install destination…",
    doneBytes: 0,
    totalBytes: state.ctx.requiredBytes,
    error: null,
  });

  try {
    await invoke("start_install", {
      options: {
        dir,
        desktop: isChecked("desktopOpt"),
        startMenu: isChecked("startMenuOpt"),
      },
    });
  } catch (error) {
    state.phase = "error";
    $("setupStatus").textContent = String(error);
    $("setupMeta").textContent = "Failed";
    setDot("setupDot", "coral");
    renderSetupActions();
    return;
  }
  pollSetup();
}

function pollSetup() {
  clearInterval(state.timer);
  state.timer = setInterval(async () => {
    let progress;
    try {
      progress = await invoke("progress");
    } catch {
      return;
    }
    applySetupProgress(progress);
    if (progress.phase === "done") {
      clearInterval(state.timer);
      state.phase = "done";
      chime();
      renderSetupActions();
    } else if (progress.phase === "error") {
      clearInterval(state.timer);
      state.phase = "error";
      tone(320, 180, "sine", 0.05, 240);
      renderSetupActions();
    }
  }, 160);
}

/* ------------------------------ Uninstall ------------------------------ */

function renderUninstall() {
  const ctx = state.ctx;
  $("uninstallVersion").textContent = `v${ctx.installedVersion || ctx.version} · ${fmtMB(ctx.installBytes)} MB`;
  $("uninstallDir").textContent = ctx.installDir;
  $("wipeLabel").textContent = `Also delete local SQLite database & diagnostic logs (${fmtMB(ctx.workspaceBytes)} MB)`;
  setChecked("keepOpt", true);
  setChecked("wipeOpt", false);
  setChecked("cleanupOpt", true);
  updateUninstallIdle();
  renderUninstallActions();
}

function updateUninstallIdle() {
  if (state.phase !== "idle") return;
  const wipe = isChecked("wipeOpt");
  const freed = fmtMB(state.ctx.installBytes);
  $("uninstallStatus").textContent = wipe
    ? `Ready to remove Meldrift binaries (${freed} MB will be freed; the local workspace will also be deleted)`
    : `Ready to remove Meldrift binaries (${freed} MB will be freed; workspace preserved)`;
  $("uninstallMeta").textContent = "Awaiting confirmation";
}

function renderUninstallActions() {
  const box = $("uninstallActions");
  box.innerHTML = "";
  if (state.phase === "idle") {
    box.append(
      makeButton("Cancel", "btn--ghost", () => void requestClose()),
      makeButton("Uninstall Meldrift", "btn--danger", () => void startUninstall()),
    );
  } else if (state.phase === "running") {
    const busy = makeButton("Removing…", "", () => {});
    busy.disabled = true;
    box.append(busy);
  } else {
    box.append(makeButton("Close", "", () => invoke("finish_close").catch(() => {})));
  }
}

function applyUninstallProgress(progress) {
  const total = progress.totalBytes || 0;
  const done = progress.doneBytes || 0;
  const percent = total > 0 ? (done / total) * 100 : 0;

  if (progress.label) $("uninstallStatus").textContent = progress.label;
  if (progress.phase === "error") {
    $("uninstallStatus").textContent = progress.error || "The uninstall failed.";
    $("uninstallMeta").textContent = "Failed";
    $("uninstallNote").textContent =
      "Some files could not be removed. Close this window and run the uninstaller again.";
    setDot("uninstallDot", "coral");
    return;
  }
  setFill("uninstallFill", progress.phase === "done" ? 100 : percent);
  if (progress.phase === "done") {
    $("uninstallMeta").textContent = `100% · ${fmtMB(total)} MB freed`;
    $("uninstallNote").textContent = isChecked("wipeOpt")
      ? "The local workspace and logs were deleted."
      : "Your local workspace and logs were kept.";
  } else {
    $("uninstallMeta").textContent = `${Math.round(percent)}% · ${fmtMB(done)} / ${fmtMB(total)} MB`;
  }
}

async function startUninstall() {
  state.phase = "running";
  renderUninstallActions();
  applyUninstallProgress({
    phase: "running",
    step: 1,
    label: "Stopping Meldrift and the local signaling service…",
    doneBytes: 0,
    totalBytes: state.ctx.installBytes,
    error: null,
  });

  try {
    await invoke("start_uninstall", {
      options: {
        keepWorkspace: isChecked("keepOpt"),
        deleteData: isChecked("wipeOpt"),
        removeShortcuts: isChecked("cleanupOpt"),
      },
    });
  } catch (error) {
    state.phase = "error";
    $("uninstallStatus").textContent = String(error);
    $("uninstallMeta").textContent = "Failed";
    setDot("uninstallDot", "coral");
    renderUninstallActions();
    return;
  }

  clearInterval(state.timer);
  state.timer = setInterval(async () => {
    let progress;
    try {
      progress = await invoke("progress");
    } catch {
      return;
    }
    applyUninstallProgress(progress);
    if (progress.phase === "done") {
      clearInterval(state.timer);
      state.phase = "done";
      tone(440, 120, "sine", 0.05, 290);
      renderUninstallActions();
    } else if (progress.phase === "error") {
      clearInterval(state.timer);
      state.phase = "error";
      renderUninstallActions();
    }
  }, 160);
}

/* ------------------------------ Window ------------------------------ */

function requestClose() {
  if (state.phase === "running") {
    const status = state.ctx.mode === "uninstall" ? $("uninstallStatus") : $("setupStatus");
    status.textContent =
      state.ctx.mode === "uninstall"
        ? "The uninstall is still running. Wait for it to finish."
        : "The install is still running. Choose Run in Background to keep it going.";
    return;
  }
  invoke("win_close").catch(() => {});
}

function wireWindow() {
  $("minimizeBtn").addEventListener("click", () => invoke("win_minimize").catch(() => {}));
  $("closeBtn").addEventListener("click", requestClose);
  $("titlebar").addEventListener("mousedown", (event) => {
    if (event.button !== 0 || event.target.closest("button")) return;
    invoke("win_drag").catch(() => {});
  });
}

function wireToggles() {
  const setupToggles = ["desktopOpt", "startMenuOpt"];
  for (const id of setupToggles) {
    const row = $(id);
    const toggle = () => {
      const next = !isChecked(id);
      setChecked(id, next);
      tone(next ? 620 : 420, 45, "sine", 0.04);
    };
    row.addEventListener("click", toggle);
    row.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        toggle();
      }
    });
  }

  const keep = $("keepOpt");
  const wipe = $("wipeOpt");
  const cleanup = $("cleanupOpt");

  const toggleKeep = () => {
    const next = !isChecked("keepOpt");
    setChecked("keepOpt", next);
    if (next) setChecked("wipeOpt", false);
    tone(next ? 620 : 420, 45, "sine", 0.04);
    updateUninstallIdle();
  };
  const toggleWipe = () => {
    const next = !isChecked("wipeOpt");
    setChecked("wipeOpt", next);
    if (next) setChecked("keepOpt", false);
    tone(next ? 420 : 620, 45, "sine", 0.04);
    updateUninstallIdle();
  };
  const toggleCleanup = () => {
    const next = !isChecked("cleanupOpt");
    setChecked("cleanupOpt", next);
    tone(next ? 620 : 420, 45, "sine", 0.04);
  };

  for (const [row, handler] of [
    [keep, toggleKeep],
    [wipe, toggleWipe],
    [cleanup, toggleCleanup],
  ]) {
    row.addEventListener("click", handler);
    row.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        handler();
      }
    });
  }
}

async function init() {
  wireWindow();
  wireToggles();

  try {
    state.ctx = await invoke("context");
  } catch (error) {
    $("pane-setup").dataset.active = "true";
    $("setupStatus").textContent = `The setup could not read this PC: ${error}`;
    $("setupMeta").textContent = "Failed";
    setDot("setupDot", "coral");
    return;
  }

  const ctx = state.ctx;
  $("versionTag").textContent = `v${ctx.version}`;

  if (ctx.mode === "uninstall") {
    $("win").dataset.mode = "uninstall";
    $("winTitle").textContent = "Meldrift Uninstaller";
    document.title = "Meldrift Uninstaller";
    $("pane-uninstall").dataset.active = "true";
    renderUninstall();
  } else {
    $("pane-setup").dataset.active = "true";
    renderSetup();
  }

  $("browseBtn").addEventListener("click", async () => {
    try {
      const picked = await invoke("pick_folder", { initial: $("installDir").value });
      if (picked) $("installDir").value = picked;
    } catch {
      /* The field stays editable. */
    }
  });
}

void init();
