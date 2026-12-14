//! Meldrift custom setup and uninstall utilities.
//!
//! One small Tauri shell serves both executables:
//!
//! * `meldrift-setup.exe` embeds the release app, the signaling sidecar and the
//!   uninstaller, then installs them into a per-user folder, creates shortcuts
//!   and registers the Windows uninstall entry. When an installation already
//!   exists it runs the same flow as an update and keeps the local workspace.
//! * `meldrift-uninstall.exe` is installed next to the app and removes the
//!   binaries, shortcuts and uninstall entry, while the user chooses whether
//!   the local SQLite workspace and logs are kept.
//!
//! Nothing here talks to the network, and no value shown in the UI is invented:
//! sizes, versions, WebView2 state and the signature state are measured.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, WebviewWindow};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Version of the app this setup carries. Read from package.json at build time.
pub const APP_VERSION: &str = env!("MELDRIFT_APP_VERSION");

const UNINSTALL_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Meldrift";
const APP_EXE: &str = "meldrift.exe";
const SERVER_EXE: &str = "meldrift-server.exe";
const UNINSTALLER_EXE: &str = "Meldrift-Uninstall.exe";
const MANIFEST: &str = "install.json";
const WORKSPACE_FOLDER: &str = "com.meldrift.desktop";

/// Files this setup writes into the install folder.
const OWNED_FILES: [&str; 8] = [
    APP_EXE,
    SERVER_EXE,
    UNINSTALLER_EXE,
    "uninstall.exe",
    MANIFEST,
    "meldrift.exe.new",
    "meldrift-server.exe.new",
    "Meldrift-Uninstall.exe.new",
];

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Setup,
    Uninstall,
}

#[derive(Clone, Copy)]
pub struct Payload {
    pub app_exe: &'static [u8],
    pub server_exe: &'static [u8],
    pub uninstaller_exe: &'static [u8],
}

impl Payload {
    fn total_bytes(&self) -> u64 {
        (self.app_exe.len() + self.server_exe.len() + self.uninstaller_exe.len()) as u64
    }

    fn complete(&self) -> bool {
        !self.app_exe.is_empty() && !self.server_exe.is_empty() && !self.uninstaller_exe.is_empty()
    }
}

pub struct InstallerState {
    kind: Kind,
    payload: Option<Payload>,
    progress: Mutex<Progress>,
    background: AtomicBool,
    busy: AtomicBool,
    installed_dir: Mutex<Option<String>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    phase: String,
    step: u8,
    label: String,
    done_bytes: u64,
    total_bytes: u64,
    error: Option<String>,
}

impl Progress {
    fn idle() -> Self {
        Self {
            phase: "idle".into(),
            step: 1,
            label: String::new(),
            done_bytes: 0,
            total_bytes: 0,
            error: None,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Context {
    mode: String,
    version: String,
    installed_version: Option<String>,
    same_version: bool,
    install_dir: String,
    default_dir: String,
    required_bytes: u64,
    has_payload: bool,
    install_bytes: u64,
    workspace_bytes: u64,
    workspace_dir: String,
    webview2: bool,
    signed: bool,
    desktop_shortcut: bool,
    start_menu_shortcut: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstallOptions {
    dir: String,
    desktop: bool,
    start_menu: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UninstallOptions {
    keep_workspace: bool,
    delete_data: bool,
    remove_shortcuts: bool,
}

struct Installed {
    dir: PathBuf,
    version: Option<String>,
}

/* --------------------------------------------------------------------------
   Small Windows helpers. Every child process runs without a console window.
   -------------------------------------------------------------------------- */

fn hidden(program: &str) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

fn run_hidden(program: &str, args: &[&str]) -> Option<String> {
    let output = hidden(program).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).to_string())
}

fn env_path(name: &str) -> PathBuf {
    std::env::var_os(name).map(PathBuf::from).unwrap_or_default()
}

fn default_dir() -> PathBuf {
    env_path("LOCALAPPDATA").join("Programs").join("Meldrift")
}

fn workspace_dir() -> PathBuf {
    env_path("APPDATA").join(WORKSPACE_FOLDER)
}

fn desktop_shortcut() -> PathBuf {
    env_path("USERPROFILE")
        .join("Desktop")
        .join("Meldrift.lnk")
}

fn start_menu_shortcut() -> PathBuf {
    env_path("APPDATA")
        .join("Microsoft")
        .join("Windows")
        .join("Start Menu")
        .join("Programs")
        .join("Meldrift.lnk")
}

fn reg_query(key: &str, value: &str) -> Option<String> {
    let text = run_hidden("reg", &["query", key, "/v", value])?;
    for line in text.lines() {
        let line = line.trim();
        let Some(rest) = line.strip_prefix(value) else {
            continue;
        };
        let rest = rest.trim_start();
        let data = rest
            .strip_prefix("REG_SZ")
            .or_else(|| rest.strip_prefix("REG_EXPAND_SZ"))
            .or_else(|| rest.strip_prefix("REG_DWORD"))?;
        let data = data.trim();
        if !data.is_empty() {
            return Some(data.to_string());
        }
    }
    None
}

fn reg_add(key: &str, name: &str, kind: &str, data: &str) -> bool {
    hidden("reg")
        .args(["add", key, "/v", name, "/t", kind, "/d", data, "/f"])
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

fn reg_delete(key: &str) {
    let _ = hidden("reg").args(["delete", key, "/f"]).output();
}

fn stop_processes() {
    for image in [APP_EXE, SERVER_EXE] {
        let _ = hidden("taskkill").args(["/F", "/IM", image]).output();
    }
    // Give Windows a moment to release the file handles before replacing them.
    std::thread::sleep(std::time::Duration::from_millis(400));
}

fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    let mut total = 0;
    for entry in entries.flatten() {
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            total += dir_size(&entry.path());
        } else {
            total += meta.len();
        }
    }
    total
}

fn read_manifest_version(dir: &Path) -> Option<String> {
    let text = fs::read_to_string(dir.join(MANIFEST)).ok()?;
    let json: serde_json::Value = serde_json::from_str(&text).ok()?;
    json.get("version")
        .and_then(|value| value.as_str())
        .map(str::to_string)
}

fn detect_installed() -> Option<Installed> {
    let version = reg_query(UNINSTALL_KEY, "DisplayVersion");
    let location = reg_query(UNINSTALL_KEY, "InstallLocation")
        .map(|value| value.trim_matches('"').trim().to_string())
        .filter(|value| !value.is_empty());

    if let Some(location) = location {
        let dir = PathBuf::from(location);
        if dir.join(APP_EXE).is_file() {
            let version = read_manifest_version(&dir).or(version);
            return Some(Installed { dir, version });
        }
    }

    let local = env_path("LOCALAPPDATA");
    for dir in [
        local.join("Programs").join("Meldrift"),
        local.join("Meldrift"),
    ] {
        if dir.join(APP_EXE).is_file() {
            let version = read_manifest_version(&dir).or(version);
            return Some(Installed { dir, version });
        }
    }
    None
}

fn webview2_installed() -> bool {
    const CLIENT: &str = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    for root in ["HKLM\\SOFTWARE\\WOW6432Node", "HKLM\\SOFTWARE", "HKCU\\Software"] {
        let key = format!("{root}\\{CLIENT}");
        if let Some(version) = reg_query(&key, "pv") {
            if version != "0.0.0.0" {
                return true;
            }
        }
    }
    false
}

/// True when this setup executable carries a valid Authenticode signature.
/// Measured once; a missing signature is reported as a local build, never as
/// "signed".
fn signed_self() -> bool {
    static SIGNED: OnceLock<bool> = OnceLock::new();
    *SIGNED.get_or_init(|| {
        let Ok(exe) = std::env::current_exe() else {
            return false;
        };
        let script = format!(
            "$s=Get-AuthenticodeSignature -LiteralPath '{}';[Console]::Out.Write($s.Status)",
            ps_path(&exe)
        );
        let Some(output) = run_hidden(
            "powershell",
            &[
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &script,
            ],
        ) else {
            return false;
        };
        output.trim() == "Valid"
    })
}

fn ps_path(path: &Path) -> String {
    path.to_string_lossy().replace('\'', "''")
}

fn create_shortcut(lnk: &Path, exe: &Path, dir: &Path) -> Result<(), String> {
    if let Some(parent) = lnk.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let script = format!(
        "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('{}');$s.TargetPath='{}';$s.WorkingDirectory='{}';$s.IconLocation='{},0';$s.Description='Meldrift';$s.Save()",
        ps_path(lnk),
        ps_path(exe),
        ps_path(dir),
        ps_path(exe)
    );
    let output = hidden("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &script,
        ])
        .output()
        .map_err(|error| format!("Could not start PowerShell: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        Err(format!(
            "Could not create {}: {}",
            lnk.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

fn write_uninstall_entry(dir: &Path, size_kb: u64) -> Result<(), String> {
    let exe = dir.join(APP_EXE);
    let uninstaller = dir.join(UNINSTALLER_EXE);
    let entries: [(&str, &str, String); 8] = [
        ("DisplayName", "REG_SZ", "Meldrift".into()),
        ("DisplayVersion", "REG_SZ", APP_VERSION.into()),
        ("Publisher", "REG_SZ", "Meldrift".into()),
        ("InstallLocation", "REG_SZ", dir.display().to_string()),
        ("DisplayIcon", "REG_SZ", exe.display().to_string()),
        (
            "UninstallString",
            "REG_SZ",
            format!("\"{}\"", uninstaller.display()),
        ),
        ("NoModify", "REG_DWORD", "1".into()),
        ("NoRepair", "REG_DWORD", "1".into()),
    ];
    for (name, kind, data) in entries {
        if !reg_add(UNINSTALL_KEY, name, kind, &data) {
            return Err(format!("Could not write the Windows uninstall entry ({name})."));
        }
    }
    let _ = reg_add(UNINSTALL_KEY, "EstimatedSize", "REG_DWORD", &size_kb.to_string());
    Ok(())
}

fn launch(dir: &Path) -> Result<(), String> {
    let exe = dir.join(APP_EXE);
    if !exe.is_file() {
        return Err(format!("{} is missing.", exe.display()));
    }
    hidden("cmd")
        .args(["/C", "start", "", &exe.display().to_string()])
        .current_dir(dir)
        .spawn()
        .map_err(|error| format!("Could not start Meldrift: {error}"))?;
    Ok(())
}

/* --------------------------------------------------------------------------
   Progress plumbing.
   -------------------------------------------------------------------------- */

fn set_progress(app: &AppHandle, update: impl FnOnce(&mut Progress)) {
    let state = app.state::<InstallerState>();
    let Ok(mut progress) = state.progress.lock() else {
        return;
    };
    update(&mut progress);
}

fn begin(app: &AppHandle, step: u8, label: &str, total_bytes: u64) {
    set_progress(app, |progress| {
        progress.phase = "running".into();
        progress.step = step;
        progress.label = label.into();
        progress.done_bytes = 0;
        progress.total_bytes = total_bytes;
        progress.error = None;
    });
}

fn write_payload(
    app: &AppHandle,
    dest: &Path,
    bytes: &[u8],
    done: &mut u64,
    total: u64,
    label: &str,
) -> Result<(), String> {
    const CHUNK: usize = 512 * 1024;
    let tmp = dest.with_extension("new");
    let mut file =
        fs::File::create(&tmp).map_err(|error| format!("Could not write {}: {error}", tmp.display()))?;
    let mut offset = 0;
    while offset < bytes.len() {
        let end = (offset + CHUNK).min(bytes.len());
        file.write_all(&bytes[offset..end])
            .map_err(|error| format!("Could not write {}: {error}", tmp.display()))?;
        *done += (end - offset) as u64;
        offset = end;
        set_progress(app, |progress| {
            progress.done_bytes = *done;
            progress.total_bytes = total;
            progress.label = label.into();
        });
    }
    file.flush()
        .map_err(|error| format!("Could not finish {}: {error}", tmp.display()))?;
    drop(file);
    let _ = fs::remove_file(dest);
    fs::rename(&tmp, dest)
        .map_err(|error| format!("Could not place {}: {error}", dest.display()))?;
    Ok(())
}

/* --------------------------------------------------------------------------
   Install / update.
   -------------------------------------------------------------------------- */

fn run_install(
    app: &AppHandle,
    payload: Payload,
    options: &InstallOptions,
    dir: &Path,
) -> Result<(), String> {
    let updating = detect_installed().is_some() || dir.join(APP_EXE).is_file();
    let total = payload.total_bytes();

    begin(
        app,
        1,
        if updating {
            "Preparing the update and closing the running app…"
        } else {
            "Preparing the install destination…"
        },
        total,
    );
    stop_processes();
    fs::create_dir_all(dir)
        .map_err(|error| format!("Could not create {}: {error}", dir.display()))?;

    set_progress(app, |progress| {
        progress.step = 2;
        progress.label = if updating {
            "Updating Meldrift.exe…".into()
        } else {
            "Installing Meldrift.exe…".into()
        };
    });

    let mut done = 0;
    write_payload(
        app,
        &dir.join(APP_EXE),
        payload.app_exe,
        &mut done,
        total,
        if updating {
            "Updating Meldrift.exe…"
        } else {
            "Installing Meldrift.exe…"
        },
    )?;
    write_payload(
        app,
        &dir.join(SERVER_EXE),
        payload.server_exe,
        &mut done,
        total,
        "Installing meldrift-server.exe & the local signaling service…",
    )?;
    write_payload(
        app,
        &dir.join(UNINSTALLER_EXE),
        payload.uninstaller_exe,
        &mut done,
        total,
        "Installing the Meldrift Uninstaller…",
    )?;

    // A Tauri NSIS install left its own uninstaller behind. This setup replaces
    // it, so the old file must not stay next to the new one.
    let legacy = dir.join("uninstall.exe");
    if legacy.is_file() {
        let _ = fs::remove_file(&legacy);
    }

    let manifest = serde_json::json!({
        "version": APP_VERSION,
        "installedAt": SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0),
        "installDir": dir.display().to_string(),
    });
    fs::write(dir.join(MANIFEST), format!("{manifest}\n"))
        .map_err(|error| format!("Could not write {}: {error}", dir.join(MANIFEST).display()))?;

    set_progress(app, |progress| {
        progress.step = 3;
        progress.label = "Creating shortcuts & registering the uninstaller…".into();
    });

    let exe = dir.join(APP_EXE);
    if options.desktop {
        create_shortcut(&desktop_shortcut(), &exe, dir)?;
    } else {
        let _ = fs::remove_file(desktop_shortcut());
    }
    if options.start_menu {
        create_shortcut(&start_menu_shortcut(), &exe, dir)?;
    } else {
        let _ = fs::remove_file(start_menu_shortcut());
    }

    let size_kb = dir_size(dir) / 1024;
    write_uninstall_entry(dir, size_kb)?;

    if let Ok(mut installed) = app.state::<InstallerState>().installed_dir.lock() {
        *installed = Some(dir.display().to_string());
    }

    set_progress(app, |progress| {
        progress.phase = "done".into();
        progress.step = 3;
        progress.done_bytes = total;
        progress.total_bytes = total;
        progress.label = if updating {
            "Update complete — Meldrift is ready to launch.".into()
        } else {
            "Installation complete — Meldrift is ready to launch.".into()
        };
    });

    if app
        .state::<InstallerState>()
        .background
        .load(Ordering::SeqCst)
    {
        let _ = launch(dir);
        app.exit(0);
    }
    Ok(())
}

/* --------------------------------------------------------------------------
   Uninstall.
   -------------------------------------------------------------------------- */

fn schedule_self_cleanup(dir: &Path) {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let script = std::env::temp_dir().join(format!("meldrift-cleanup-{}.cmd", std::process::id()));
    let body = format!(
        "@echo off\r\n:loop\r\ndel /f /q \"{exe}\" >nul 2>&1\r\nif not exist \"{exe}\" goto done\r\nping -n 2 127.0.0.1 >nul\r\ngoto loop\r\n:done\r\nrmdir \"{dir}\" >nul 2>&1\r\ndel /f /q \"%~f0\" >nul 2>&1\r\n",
        exe = exe.display(),
        dir = dir.display(),
    );
    if fs::write(&script, body).is_ok() {
        let _ = hidden("cmd")
            .args(["/C", &script.display().to_string()])
            .spawn();
    }
}

fn run_uninstall(app: &AppHandle, options: &UninstallOptions) -> Result<(), String> {
    let dir = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(PathBuf::from))
        .filter(|dir| dir.join(APP_EXE).is_file() || dir.join(UNINSTALLER_EXE).is_file())
        .or_else(|| detect_installed().map(|installed| installed.dir))
        .unwrap_or_else(default_dir);

    let workspace = workspace_dir();
    let wipe = options.delete_data || !options.keep_workspace;
    let workspace_bytes = dir_size(&workspace);
    let total = dir_size(&dir) + if wipe { workspace_bytes } else { 0 };

    begin(
        app,
        1,
        "Stopping Meldrift and the local signaling service…",
        total,
    );
    stop_processes();

    set_progress(app, |progress| {
        progress.step = 2;
        progress.label = "Removing application files…".into();
    });

    // The running uninstaller cannot delete its own file (Windows reports
    // "Access is denied"). The cleanup script removes it after this process
    // exits, so it is skipped here instead of failing the whole uninstall.
    let current = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.canonicalize().ok());
    let mut done = 0;
    let mut failures: Vec<String> = Vec::new();
    for name in OWNED_FILES {
        let path = dir.join(name);
        if !path.is_file() {
            continue;
        }
        if let Some(current) = &current {
            if path.canonicalize().ok().as_ref() == Some(current) {
                continue;
            }
        }
        let size = fs::metadata(&path).map(|meta| meta.len()).unwrap_or(0);
        match fs::remove_file(&path) {
            Ok(()) => {
                done += size;
                set_progress(app, |progress| progress.done_bytes = done);
            }
            Err(error) => failures.push(format!("{}: {error}", path.display())),
        }
    }

    if !failures.is_empty() {
        // Keep the shortcuts, the uninstall entry and this uninstaller in
        // place: the user can close the window and run it again.
        return Err(format!(
            "Could not remove {} file(s): {}. Close this window and run the uninstaller again.",
            failures.len(),
            failures.join("; ")
        ));
    }

    set_progress(app, |progress| {
        progress.step = 3;
        progress.label = "Removing shortcuts and the Windows uninstall entry…".into();
    });

    if options.remove_shortcuts {
        let _ = fs::remove_file(desktop_shortcut());
        let _ = fs::remove_file(start_menu_shortcut());
    }
    reg_delete(UNINSTALL_KEY);

    if wipe {
        if workspace.is_dir() {
            fs::remove_dir_all(&workspace).map_err(|error| {
                format!("Could not remove {}: {error}", workspace.display())
            })?;
        }
    }

    schedule_self_cleanup(&dir);

    set_progress(app, |progress| {
        progress.phase = "done".into();
        progress.step = 3;
        progress.done_bytes = total;
        progress.total_bytes = total;
        progress.label = if wipe {
            "Meldrift removed cleanly from this PC, including its local workspace.".into()
        } else {
            "Meldrift removed cleanly from this PC. Your local workspace was kept.".into()
        };
    });
    Ok(())
}

/* --------------------------------------------------------------------------
   Commands.
   -------------------------------------------------------------------------- */

#[tauri::command]
fn context(state: tauri::State<'_, InstallerState>) -> Context {
    let installed = detect_installed();
    let installed_version = installed.as_ref().and_then(|item| item.version.clone());
    let install_dir = installed
        .as_ref()
        .map(|item| item.dir.clone())
        .unwrap_or_else(default_dir);
    let required_bytes = state.payload.map(|payload| payload.total_bytes()).unwrap_or(0);
    let mode = match state.kind {
        Kind::Uninstall => "uninstall",
        Kind::Setup if installed.is_some() => "update",
        Kind::Setup => "install",
    };
    Context {
        mode: mode.into(),
        version: APP_VERSION.into(),
        same_version: installed_version.as_deref() == Some(APP_VERSION),
        installed_version,
        install_dir: install_dir.display().to_string(),
        default_dir: default_dir().display().to_string(),
        required_bytes,
        has_payload: state.payload.map(|payload| payload.complete()).unwrap_or(false),
        install_bytes: dir_size(&install_dir),
        workspace_bytes: dir_size(&workspace_dir()),
        workspace_dir: workspace_dir().display().to_string(),
        webview2: webview2_installed(),
        signed: signed_self(),
        desktop_shortcut: desktop_shortcut().is_file(),
        start_menu_shortcut: start_menu_shortcut().is_file(),
    }
}

#[tauri::command]
fn progress(state: tauri::State<'_, InstallerState>) -> Progress {
    state
        .progress
        .lock()
        .map(|progress| progress.clone())
        .unwrap_or_else(|_| Progress::idle())
}

#[tauri::command]
fn start_install(
    app: AppHandle,
    state: tauri::State<'_, InstallerState>,
    options: InstallOptions,
) -> Result<(), String> {
    let dir = options.dir.trim().trim_matches('"').to_string();
    if dir.is_empty() || !Path::new(&dir).is_absolute() {
        return Err("Choose an absolute install folder.".into());
    }
    let payload = state
        .payload
        .ok_or("This build has no installer payload. Build it with `bun run installer:build`.")?;
    if !payload.complete() {
        return Err(
            "This build has no installer payload. Build it with `bun run installer:build`.".into(),
        );
    }
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err("An operation is already running.".into());
    }

    let handle = app.clone();
    let options = InstallOptions { dir: dir.clone(), ..options };
    std::thread::spawn(move || {
        let result = run_install(&handle, payload, &options, Path::new(&dir));
        handle
            .state::<InstallerState>()
            .busy
            .store(false, Ordering::SeqCst);
        if let Err(error) = result {
            set_progress(&handle, |progress| {
                progress.phase = "error".into();
                progress.error = Some(error.clone());
                progress.label = error;
            });
            // A hidden (Run in Background) setup must never leave the error
            // invisible: bring the window back so the user can read it.
            let state = handle.state::<InstallerState>();
            if state.background.load(Ordering::SeqCst) {
                state.background.store(false, Ordering::SeqCst);
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
        }
    });
    Ok(())
}

#[tauri::command]
fn start_uninstall(
    app: AppHandle,
    state: tauri::State<'_, InstallerState>,
    options: UninstallOptions,
) -> Result<(), String> {
    if state.busy.swap(true, Ordering::SeqCst) {
        return Err("An operation is already running.".into());
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        let result = run_uninstall(&handle, &options);
        handle
            .state::<InstallerState>()
            .busy
            .store(false, Ordering::SeqCst);
        if let Err(error) = result {
            set_progress(&handle, |progress| {
                progress.phase = "error".into();
                progress.error = Some(error.clone());
                progress.label = error;
            });
        }
    });
    Ok(())
}

#[tauri::command]
fn pick_folder(initial: String) -> Option<String> {
    let initial = ps_path(Path::new(&initial));
    let script = format!(
        "Add-Type -AssemblyName System.Windows.Forms;$d=New-Object System.Windows.Forms.FolderBrowserDialog;$d.Description='Choose the Meldrift install folder';$d.ShowNewFolderButton=$true;if('{initial}' -ne ''){{$d.SelectedPath='{initial}'}};if($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK){{[Console]::Out.Write($d.SelectedPath)}}"
    );
    let output = hidden("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-STA",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            &script,
        ])
        .output()
        .ok()?;
    let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if path.is_empty() {
        None
    } else {
        Some(path)
    }
}

#[tauri::command]
fn win_minimize(window: WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
fn win_close(app: AppHandle, state: tauri::State<'_, InstallerState>) {
    // Alt+F4 and the title-bar close button both end here. An install or
    // uninstall in progress must not be killed halfway through.
    if state.busy.load(Ordering::SeqCst) {
        return;
    }
    app.exit(0);
}

#[tauri::command]
fn win_drag(window: WebviewWindow) {
    let _ = window.start_dragging();
}

#[tauri::command]
fn hide_to_background(app: AppHandle, state: tauri::State<'_, InstallerState>) {
    state.background.store(true, Ordering::SeqCst);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

#[tauri::command]
fn launch_and_exit(app: AppHandle, state: tauri::State<'_, InstallerState>) -> Result<(), String> {
    let dir = state
        .installed_dir
        .lock()
        .ok()
        .and_then(|dir| dir.clone())
        .map(PathBuf::from)
        .unwrap_or_else(default_dir);
    launch(&dir)?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn finish_close(app: AppHandle, state: tauri::State<'_, InstallerState>) {
    if state.busy.load(Ordering::SeqCst) {
        return;
    }
    app.exit(0);
}

pub fn run(payload: Option<Payload>, kind: Kind) {
    let state = InstallerState {
        kind,
        payload,
        progress: Mutex::new(Progress::idle()),
        background: AtomicBool::new(false),
        busy: AtomicBool::new(false),
        installed_dir: Mutex::new(None),
    };

    let app = tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            context,
            progress,
            start_install,
            start_uninstall,
            pick_folder,
            win_minimize,
            win_close,
            win_drag,
            hide_to_background,
            launch_and_exit,
            finish_close
        ])
        .setup(move |app| {
            if let Some(window) = app.get_webview_window("main") {
                let title = match kind {
                    Kind::Setup => "Meldrift Setup",
                    Kind::Uninstall => "Meldrift Uninstaller",
                };
                let _ = window.set_title(title);
                let _ = window.show();
                let _ = window.set_focus();
            }
            Ok(())
        })
        // A close request (Alt+F4, taskbar, title bar) is refused while an
        // install or uninstall is running, so a half-written install cannot
        // happen. The frontend shows the progress and the Run in Background
        // option instead.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let busy = window
                    .app_handle()
                    .state::<InstallerState>()
                    .busy
                    .load(Ordering::SeqCst);
                if busy {
                    api.prevent_close();
                }
            }
        })
        .run(tauri::generate_context!());

    if let Err(error) = app {
        eprintln!("Meldrift setup failed: {error}");
    }
}
