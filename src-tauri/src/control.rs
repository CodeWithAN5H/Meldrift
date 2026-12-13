//! Remote-control input injection.
//!
//! The host's game runs on this machine. A granted controller sends keyboard
//! and mouse events over a WebRTC data channel; the React layer validates the
//! grant and forwards a small batch here, where Windows `SendInput` injects it.
//!
//! Deliberate limits:
//!   - No hooks are installed into games, no code is injected, no memory is
//!     touched, and no anti-cheat/DRM check is bypassed.
//!   - `SendInput` is system-wide. Meldrift therefore *arms* one target window,
//!     forces it to the foreground before a grant, and watches it. If the
//!     window closes, is minimised, or loses focus, input stops immediately and
//!     every held key/button is released. The target is never described as a
//!     sandbox; the guarantee is focus-based, backed by the watchdog.
//!   - Injection is refused unless the host explicitly armed a target and the
//!     frontend still holds an active, server-issued grant.
//!
//! Every failure path calls `release_all`, so a remote player cannot leave a key
//! physically stuck down on the host's keyboard.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlTarget {
    pub id: String,
    pub title: String,
    pub process: String,
    pub minimized: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArmedTarget {
    pub id: String,
    pub title: String,
    pub process: String,
    /// True when the window lost focus; keys are released and injection is
    /// refused until the host explicitly resumes.
    pub paused: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyInput {
    #[serde(default)]
    pub scan: u32,
    /// The virtual-key code lets Windows translate the key into a character for
    /// ordinary applications. Games still see the physical scan code.
    #[serde(default)]
    pub vk: u32,
    #[serde(default)]
    pub extended: bool,
    #[serde(default)]
    pub down: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveInput {
    #[serde(default)]
    pub dx: i32,
    #[serde(default)]
    pub dy: i32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ButtonInput {
    #[serde(default)]
    pub button: u8,
    #[serde(default)]
    pub down: bool,
}

/// An absolute pointer position on the shared picture, 0..=65535 on each
/// axis. The host maps it onto the armed monitor (or window client area), so
/// the controller's pointer lands exactly where they see it on the stream.
#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AbsoluteInput {
    #[serde(default)]
    pub x: u32,
    #[serde(default)]
    pub y: u32,
}

/// A small, bounded batch. The controller coalesces mouse movement before it
/// gets here; the limits stop a malicious client from making one huge call.
#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct InputBatch {
    #[serde(default)]
    pub keys: Vec<KeyInput>,
    #[serde(default)]
    pub moves: Vec<MoveInput>,
    #[serde(default)]
    pub buttons: Vec<ButtonInput>,
    #[serde(default)]
    pub wheel: i32,
    /// Absolute pointer position, applied before buttons and keys.
    #[serde(default)]
    pub to: Option<AbsoluteInput>,
}

/// Targets with this id prefix are whole monitors ("Entire screen"), not one
/// window. The suffix is the monitor index from `control_targets`.
pub const DESKTOP_PREFIX: &str = "desktop:";

/// The process name reported for monitor targets. Real windows always carry
/// an executable name (`*.exe`), so this can never collide with one.
pub const DESKTOP_PROCESS: &str = "Desktop";

pub const MAX_KEYS_PER_BATCH: usize = 24;
pub const MAX_MOVES_PER_BATCH: usize = 64;
pub const MAX_BUTTONS_PER_BATCH: usize = 12;
pub const MAX_MOVE_DELTA: i32 = 4_000;
pub const MAX_WHEEL_DELTA: i32 = 6_000;

/// How often the host checks that the armed window is still focused. Short
/// enough that input cannot keep flowing into another application for long:
/// `SendInput` is foreground-oriented, so the gap between a focus change and
/// the pause is the window in which a click could land somewhere else.
pub const WATCHDOG_INTERVAL_MS: u64 = 120;

/// How long the host's cursor may stay confined without any injected input.
/// Bounds the damage of a granted controller that stops sending (crash, hung
/// client): the host gets their cursor back automatically, and the next batch
/// re-confines it while input flows again.
pub const UNCLIP_AFTER_IDLE: std::time::Duration = std::time::Duration::from_secs(3);

/// What the watchdog should do about the armed window right now. Pure so the
/// focus rules are unit-tested on every platform, not just Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TargetVerdict {
    /// Keep injecting: the armed window is foreground and visible.
    Ok,
    /// Nothing is armed, or injection is already paused: do nothing.
    Idle,
    /// The window exists and is visible but lost focus: release and pause.
    ShouldPause,
    /// The window closed or was minimised: disarm and invalidate the grant.
    ShouldInvalidate,
}

pub fn target_verdict(
    armed: bool,
    paused: bool,
    window_exists: bool,
    minimised: bool,
    foreground: bool,
) -> TargetVerdict {
    if !armed || paused {
        return TargetVerdict::Idle;
    }
    if !window_exists || minimised {
        return TargetVerdict::ShouldInvalidate;
    }
    if !foreground {
        return TargetVerdict::ShouldPause;
    }
    TargetVerdict::Ok
}

/// Virtual keys a remote player may never press. The renderer blocks these
/// shortcuts too, but the webview is not the trust boundary: every batch is
/// checked here before `SendInput` runs.
pub const BLOCKED_VK: [u32; 5] = [
    0x2C, // PrintScreen
    0x5B, // Left Windows
    0x5C, // Right Windows
    0x7A, // F11
    0x7B, // F12
];

/// Chords that leave the armed window or reach the host's shell. `alt`, `ctrl`
/// and `shift` start from what is already held; keys inside the batch update
/// them in order, so a chord cannot slip through by sharing one batch.
pub fn blocked_chord(
    batch: &InputBatch,
    alt: bool,
    ctrl: bool,
    shift: bool,
) -> Option<&'static str> {
    let mut alt = alt;
    let mut ctrl = ctrl;
    let mut shift = shift;
    for key in &batch.keys {
        let vk = key.vk;
        let is_alt = matches!(vk, 0x12 | 0xA4 | 0xA5);
        let is_ctrl = matches!(vk, 0x11 | 0xA2 | 0xA3);
        let is_shift = matches!(vk, 0x10 | 0xA0 | 0xA1);
        if key.down {
            // Alt+Tab and Alt+F4 leave the game for another window.
            if (alt || is_alt) && matches!(vk, 0x09 | 0x73) {
                return Some("Alt+Tab and Alt+F4 are not sent to the host.");
            }
            // Ctrl+Shift+Esc opens the host's Task Manager.
            if (ctrl || is_ctrl) && (shift || is_shift) && vk == 0x1B {
                return Some("Ctrl+Shift+Esc is not sent to the host.");
            }
            alt = alt || is_alt;
            ctrl = ctrl || is_ctrl;
            shift = shift || is_shift;
        } else {
            if is_alt {
                alt = false;
            }
            if is_ctrl {
                ctrl = false;
            }
            if is_shift {
                shift = false;
            }
        }
    }
    None
}

/// Keys refused unless the host allowed system shortcuts for an entire-screen
/// grant. Window grants never allow them: they would leave the approved window.
pub fn blocked_key(batch: &InputBatch, system_keys: bool) -> Option<&'static str> {
    if system_keys {
        return None;
    }
    batch
        .keys
        .iter()
        .any(|key| key.down && BLOCKED_VK.contains(&key.vk))
        .then_some("That key is blocked for remote control")
}

/// Pure validation shared by Windows and the non-Windows stub, so the protocol
/// rules are testable everywhere. Which keys are allowed depends on the armed
/// target, so `blocked_key` and `blocked_chord` are checked where it is known.
pub fn validate_batch(batch: &InputBatch) -> Result<(), String> {
    if batch.keys.len() > MAX_KEYS_PER_BATCH {
        return Err("Too many key events in one input batch".into());
    }
    if batch.moves.len() > MAX_MOVES_PER_BATCH {
        return Err("Too many mouse moves in one input batch".into());
    }
    if batch.buttons.len() > MAX_BUTTONS_PER_BATCH {
        return Err("Too many mouse button events in one input batch".into());
    }
    for key in &batch.keys {
        // Set 1 scan codes are one byte. Extended keys carry the 0xE0 prefix,
        // which is expressed with the extended flag, not a wider number.
        if key.scan == 0 || key.scan > 0xFF {
            return Err("Unknown keyboard scan code".into());
        }
        if key.vk == 0 || key.vk > 0xFF {
            return Err("Unknown virtual key".into());
        }
    }
    if let Some(to) = batch.to {
        if to.x > 0xFFFF || to.y > 0xFFFF {
            return Err("Pointer position is out of range".into());
        }
    }
    for movement in &batch.moves {
        // `unsigned_abs` cannot overflow: `i32::MIN.abs()` panics in debug and
        // wraps negative in release, which would slip past this bound.
        if movement.dx.unsigned_abs() > MAX_MOVE_DELTA as u32
            || movement.dy.unsigned_abs() > MAX_MOVE_DELTA as u32
        {
            return Err("Mouse movement is out of range".into());
        }
    }
    for button in &batch.buttons {
        if !(1..=3).contains(&button.button) {
            return Err("Unknown mouse button".into());
        }
    }
    if batch.wheel.unsigned_abs() > MAX_WHEEL_DELTA as u32 {
        return Err("Mouse wheel delta is out of range".into());
    }
    Ok(())
}

pub fn init(app: &tauri::AppHandle) {
    install_panic_hook();
    platform::init(app);
}

/// A panic must not leave a key held on the host's keyboard. The release build
/// uses `panic = "abort"`, so no destructor or `Drop` runs, but the panic hook
/// still does. Every held key and button is released before the process ends.
fn install_panic_hook() {
    use std::sync::Once;
    static INSTALLED: Once = Once::new();
    INSTALLED.call_once(|| {
        let previous = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            platform::panic_release();
            previous(info);
        }));
    });
}

/// Windows locked or went to sleep. This runs before the webview is notified so
/// queued frames cannot be injected after the lock and every held key/button is
/// released immediately. The webview still revokes the server grant itself.
pub fn on_session_lock(reason: &str) {
    platform::lock(reason);
}

/// Windows unlocked or resumed onto the normal desktop. Retries any key-up or
/// button-up that Windows refused while the secure desktop owned input, so a
/// key held at lock time does not stay down in the game after unlock. This
/// never re-arms or resumes control.
pub fn on_session_unlock() {
    platform::retry_stuck_releases();
}

pub fn shutdown() {
    platform::shutdown();
}

#[tauri::command]
pub fn control_targets() -> Result<Vec<ControlTarget>, String> {
    platform::targets()
}

/// `system_keys` only matters for an entire-screen target: it lets the
/// controller use Alt+Tab, the Windows key and similar shortcuts.
#[tauri::command]
pub fn control_arm(
    app: tauri::AppHandle,
    id: String,
    system_keys: Option<bool>,
) -> Result<ArmedTarget, String> {
    if !crate::session::supported() {
        return Err("Windows session lock detection is unavailable, so remote control cannot be armed.".into());
    }
    if crate::session::is_locked() {
        return Err("Windows is locked. Remote control can be granted after you unlock.".into());
    }
    platform::arm(&app, &id, system_keys.unwrap_or(false))
}

#[tauri::command]
pub fn control_end() -> Result<(), String> {
    platform::end();
    Ok(())
}

#[tauri::command]
pub fn control_inject(batch: InputBatch) -> Result<(), String> {
    validate_batch(&batch)?;
    if !crate::session::supported() {
        return Err("Windows session lock detection is unavailable, so remote input was not sent.".into());
    }
    if crate::session::is_locked() {
        return Err("Windows is locked, so remote input was not sent.".into());
    }
    platform::inject(&batch)
}

#[tauri::command]
pub fn control_armed() -> Result<Option<ArmedTarget>, String> {
    Ok(platform::armed())
}

#[tauri::command]
pub fn control_cursor_hidden() -> bool {
    platform::cursor_hidden()
}

#[tauri::command]
pub fn control_resume() -> Result<ArmedTarget, String> {
    if !crate::session::supported() {
        return Err("Windows session lock detection is unavailable, so remote control cannot resume.".into());
    }
    if crate::session::is_locked() {
        return Err("Windows is locked. Remote control stays revoked until you unlock and grant it again.".into());
    }
    platform::resume()
}

#[cfg(windows)]
mod platform {
    use super::{ArmedTarget, ControlTarget, InputBatch};
    use std::collections::{HashMap, HashSet};
    use std::ffi::c_void;
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};
    use tauri::Emitter;

    type Hwnd = isize;

    const INPUT_MOUSE: u32 = 0;
    const INPUT_KEYBOARD: u32 = 1;

    const KEYEVENTF_EXTENDEDKEY: u32 = 0x0001;
    const KEYEVENTF_KEYUP: u32 = 0x0002;

    const MOUSEEVENTF_MOVE: u32 = 0x0001;
    const MOUSEEVENTF_LEFTDOWN: u32 = 0x0002;
    const MOUSEEVENTF_LEFTUP: u32 = 0x0004;
    const MOUSEEVENTF_RIGHTDOWN: u32 = 0x0008;
    const MOUSEEVENTF_RIGHTUP: u32 = 0x0010;
    const MOUSEEVENTF_MIDDLEDOWN: u32 = 0x0020;
    const MOUSEEVENTF_MIDDLEUP: u32 = 0x0040;
    const MOUSEEVENTF_WHEEL: u32 = 0x0800;
    const MOUSEEVENTF_VIRTUALDESK: u32 = 0x4000;
    const MOUSEEVENTF_ABSOLUTE: u32 = 0x8000;

    const SM_XVIRTUALSCREEN: i32 = 76;
    const SM_YVIRTUALSCREEN: i32 = 77;
    const SM_CXVIRTUALSCREEN: i32 = 78;
    const SM_CYVIRTUALSCREEN: i32 = 79;
    const MONITORINFOF_PRIMARY: u32 = 1;
    const GA_ROOT: u32 = 2;

    const SW_RESTORE: i32 = 9;
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const DWMWA_CLOAKED: u32 = 14;

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct Rect {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct CursorInfo {
        size: u32,
        flags: u32,
        cursor: isize,
        position: Point,
    }

    const CURSOR_SHOWING: u32 = 0x0000_0001;

    /// True while an application hides the mouse pointer, which is what games
    /// do while the mouse turns the camera. The controller then sends
    /// relative movement, because absolute positions stop at the screen edge
    /// and limit how far the camera can turn.
    pub fn cursor_hidden() -> bool {
        let mut info = CursorInfo {
            size: std::mem::size_of::<CursorInfo>() as u32,
            ..Default::default()
        };
        unsafe {
            if GetCursorInfo(&mut info) == 0 {
                return false;
            }
        }
        info.flags & CURSOR_SHOWING == 0
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    struct MonitorInfo {
        size: u32,
        monitor: Rect,
        work: Rect,
        flags: u32,
    }

    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_NOREPEAT: u32 = 0x4000;
    const VK_F12: u32 = 0x7B;
    const WM_HOTKEY: u32 = 0x0312;
    const PM_REMOVE: u32 = 0x0001;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct MouseInput {
        dx: i32,
        dy: i32,
        mouse_data: u32,
        flags: u32,
        time: u32,
        extra_info: usize,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct KeyboardInput {
        vk: u16,
        scan: u16,
        flags: u32,
        time: u32,
        extra_info: usize,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct HardwareInput {
        msg: u32,
        param_l: u16,
        param_h: u16,
    }

    #[repr(C)]
    union InputUnion {
        mi: MouseInput,
        ki: KeyboardInput,
        hi: HardwareInput,
    }

    #[repr(C)]
    struct Input {
        kind: u32,
        data: InputUnion,
    }

    #[repr(C)]
    struct Msg {
        hwnd: Hwnd,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        point_x: i32,
        point_y: i32,
        private: u32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn SendInput(count: u32, inputs: *const Input, size: i32) -> u32;
        fn EnumWindows(
            callback: Option<unsafe extern "system" fn(Hwnd, isize) -> i32>,
            param: isize,
        ) -> i32;
        fn GetWindowTextW(hwnd: Hwnd, buffer: *mut u16, max: i32) -> i32;
        fn GetWindowTextLengthW(hwnd: Hwnd) -> i32;
        fn IsWindowVisible(hwnd: Hwnd) -> i32;
        fn IsWindow(hwnd: Hwnd) -> i32;
        fn IsIconic(hwnd: Hwnd) -> i32;
        fn GetForegroundWindow() -> Hwnd;
        fn SetForegroundWindow(hwnd: Hwnd) -> i32;
        fn ShowWindow(hwnd: Hwnd, command: i32) -> i32;
        fn GetWindowThreadProcessId(hwnd: Hwnd, pid: *mut u32) -> u32;
        fn GetClientRect(hwnd: Hwnd, rect: *mut Rect) -> i32;
        fn ClientToScreen(hwnd: Hwnd, point: *mut Point) -> i32;
        fn ClipCursor(rect: *const Rect) -> i32;
        fn RegisterHotKey(hwnd: Hwnd, id: i32, modifiers: u32, key: u32) -> i32;
        #[allow(dead_code)] // only the ignored native input test moves the cursor.
        fn SetCursorPos(x: i32, y: i32) -> i32;
        fn PeekMessageW(msg: *mut Msg, hwnd: Hwnd, min: u32, max: u32, remove: u32) -> i32;
        fn TranslateMessage(msg: *const Msg) -> i32;
        fn DispatchMessageW(msg: *const Msg) -> isize;
        fn EnumDisplayMonitors(
            hdc: isize,
            clip: *const Rect,
            callback: Option<unsafe extern "system" fn(isize, isize, *mut Rect, isize) -> i32>,
            param: isize,
        ) -> i32;
        fn GetMonitorInfoW(monitor: isize, info: *mut MonitorInfo) -> i32;
        fn GetSystemMetrics(index: i32) -> i32;
        fn GetCursorPos(point: *mut Point) -> i32;
        fn GetCursorInfo(info: *mut CursorInfo) -> i32;
        fn WindowFromPoint(point: Point) -> Hwnd;
        fn GetAncestor(hwnd: Hwnd, flags: u32) -> Hwnd;
        fn BringWindowToTop(hwnd: Hwnd) -> i32;
        fn AttachThreadInput(attach: u32, attach_to: u32, on: i32) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentProcessId() -> u32;
        fn GetCurrentThreadId() -> u32;
        fn OpenProcess(access: u32, inherit: i32, pid: u32) -> isize;
        fn QueryFullProcessImageNameW(
            process: isize,
            flags: u32,
            buffer: *mut u16,
            size: *mut u32,
        ) -> i32;
        fn CloseHandle(handle: isize) -> i32;
    }

    #[link(name = "dwmapi")]
    extern "system" {
        fn DwmGetWindowAttribute(
            hwnd: Hwnd,
            attribute: u32,
            value: *mut c_void,
            size: u32,
        ) -> i32;
    }

    #[derive(Debug)]
    struct Armed {
        /// The approved window; 0 for an entire-screen grant.
        hwnd: Hwnd,
        title: String,
        process: String,
        generation: u64,
        paused: bool,
        /// Set for an entire-screen grant: the monitor's rectangle in virtual
        /// desktop pixels. Input then follows the host's foreground window,
        /// like a remote-desktop tool, instead of being tied to one window.
        desktop: Option<(String, RectBox)>,
        /// Entire-screen grants only: Alt+Tab, the Windows key and similar
        /// shortcuts are allowed.
        system_keys: bool,
    }

    /// `Rect` without `Debug` noise in `Armed`'s derive.
    #[derive(Clone, Copy, Debug, Default)]
    struct RectBox {
        left: i32,
        top: i32,
        right: i32,
        bottom: i32,
    }

    #[derive(Default, Clone)]
    struct Held {
        /// scan code → (virtual key, extended)
        keys: HashMap<u16, (u16, bool)>,
        buttons: HashSet<u8>,
    }

    #[derive(Default)]
    struct State {
        armed: Option<Armed>,
        held: Held,
        generation: u64,
        /// When input was last successfully injected. The watchdog uses it to
        /// free the cursor if a controller goes silent while still granted, so
        /// a disconnected or hung client cannot leave the cursor confined.
        last_inject: Option<Instant>,
        /// Releases Windows refused (for example on the secure desktop during
        /// a lock). Kept so the key-up/button-up is retried once input is
        /// accepted again instead of being forgotten.
        stuck: Held,
    }

    /// `Mutex::new(State::default())` is not const-friendly, so the state is
    /// created on first use and never torn down.
    fn state() -> &'static Mutex<State> {
        static STATE: OnceLock<Mutex<State>> = OnceLock::new();
        STATE.get_or_init(|| Mutex::new(State::default()))
    }

    fn app_handle() -> &'static Mutex<Option<tauri::AppHandle>> {
        static APP: OnceLock<Mutex<Option<tauri::AppHandle>>> = OnceLock::new();
        APP.get_or_init(|| Mutex::new(None))
    }

    pub fn init(app: &tauri::AppHandle) {
        if let Ok(mut slot) = app_handle().lock() {
            *slot = Some(app.clone());
        }
        let handle = app.clone();
        // A global hotkey is the emergency stop that works while the game owns
        // the keyboard. It does not capture or inspect any keystrokes.
        std::thread::spawn(move || unsafe {
            if RegisterHotKey(0, 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_F12) == 0 {
                eprintln!("[meldrift] Ctrl+Alt+F12 could not be registered for emergency stop");
                return;
            }
            let mut message: Msg = std::mem::zeroed();
            loop {
                // PM_REMOVE: with PM_NOREMOVE (0) the same WM_HOTKEY is peeked
                // forever and the emergency stop runs in a tight loop.
                let result = PeekMessageW(&mut message, 0, 0, 0, PM_REMOVE);
                if result == 0 {
                    std::thread::sleep(Duration::from_millis(40));
                    continue;
                }
                if message.message == WM_HOTKEY {
                    emergency(&handle);
                } else {
                    TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
            }
        });
    }

    fn emit(app: &tauri::AppHandle, event: &str, payload: &str) {
        let _ = app.emit(event, payload.to_string());
    }

    fn emergency(app: &tauri::AppHandle) {
        unclip_cursor();
        let released = {
            let mut guard = match state().lock() {
                Ok(guard) => guard,
                Err(poison) => poison.into_inner(),
            };
            release_all(&mut guard);
            guard.armed = None;
            guard.generation += 1;
            true
        };
        if released {
            emit(app, "control://emergency", "Emergency stop: control released.");
        }
    }

    pub fn shutdown() {
        unclip_cursor();
        let mut guard = match state().lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        release_all(&mut guard);
        guard.armed = None;
        guard.generation += 1;
    }

    /// Best-effort release from the panic hook. `try_lock` is deliberate: the
    /// panicking thread may still own the mutex, and blocking here would hang
    /// the process instead of aborting it.
    pub fn panic_release() {
        unclip_cursor();
        let mut guard = match state().try_lock() {
            Ok(guard) => guard,
            Err(std::sync::TryLockError::Poisoned(poison)) => poison.into_inner(),
            Err(std::sync::TryLockError::WouldBlock) => return,
        };
        release_all(&mut guard);
        guard.armed = None;
        guard.generation += 1;
    }

    /// Fail closed before the frontend sees the lock event. The current grant is
    /// invalidated in Rust, not merely hidden in UI state, so an unresponsive
    /// webview cannot inject a held key or queued frame after unlock.
    pub fn lock(reason: &str) {
        unclip_cursor();
        let (had_armed, held, releases) = {
            let mut guard = match state().lock() {
                Ok(guard) => guard,
                Err(poison) => poison.into_inner(),
            };
            let held = guard.held.clone();
            let (had_armed, releases) = disarm(&mut guard);
            (had_armed, held, releases)
        };
        if !releases.is_empty() {
            // The lock notification usually arrives after Windows has switched
            // to the secure desktop, where SendInput is refused. Keep what was
            // held so the release is retried on unlock.
            let refused = unsafe { dispatch(&releases) }.is_err();
            if refused {
                let mut guard = match state().lock() {
                    Ok(guard) => guard,
                    Err(poison) => poison.into_inner(),
                };
                remember_stuck(&mut guard, held);
            }
        }
        if had_armed {
            if let Ok(slot) = app_handle().lock() {
                if let Some(app) = slot.as_ref() {
                    emit(app, "control://invalidated", reason);
                }
            }
        }
    }

    fn title_of(hwnd: Hwnd) -> String {
        unsafe {
            let length = GetWindowTextLengthW(hwnd);
            if length <= 0 {
                return String::new();
            }
            let mut buffer = vec![0u16; length as usize + 1];
            let written = GetWindowTextW(hwnd, buffer.as_mut_ptr(), buffer.len() as i32);
            if written <= 0 {
                return String::new();
            }
            String::from_utf16_lossy(&buffer[..written as usize])
        }
    }

    fn process_of(hwnd: Hwnd) -> String {
        unsafe {
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == 0 {
                return String::new();
            }
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle == 0 {
                return String::new();
            }
            let mut buffer = vec![0u16; 1_024];
            let mut size = buffer.len() as u32;
            let ok = QueryFullProcessImageNameW(handle, 0, buffer.as_mut_ptr(), &mut size);
            CloseHandle(handle);
            if ok == 0 {
                return String::new();
            }
            let path = String::from_utf16_lossy(&buffer[..size as usize]);
            path.rsplit(['\\', '/']).next().unwrap_or(&path).to_string()
        }
    }

    fn is_cloaked(hwnd: Hwnd) -> bool {
        unsafe {
            let mut cloaked: u32 = 0;
            let result = DwmGetWindowAttribute(
                hwnd,
                DWMWA_CLOAKED,
                &mut cloaked as *mut u32 as *mut c_void,
                std::mem::size_of::<u32>() as u32,
            );
            result == 0 && cloaked != 0
        }
    }

    unsafe extern "system" fn collect(hwnd: Hwnd, param: isize) -> i32 {
        let list = &mut *(param as *mut Vec<ControlTarget>);
        if IsWindowVisible(hwnd) == 0 || is_cloaked(hwnd) {
            return 1;
        }
        let title = title_of(hwnd);
        if title.trim().is_empty() || title == "Program Manager" {
            return 1;
        }
        let process = process_of(hwnd);
        if process.eq_ignore_ascii_case("meldrift.exe") {
            return 1;
        }
        list.push(ControlTarget {
            id: hwnd.to_string(),
            title,
            process,
            minimized: IsIconic(hwnd) != 0,
        });
        1
    }

    unsafe extern "system" fn collect_monitor(
        monitor: isize,
        _hdc: isize,
        _rect: *mut Rect,
        param: isize,
    ) -> i32 {
        let list = &mut *(param as *mut Vec<(RectBox, bool)>);
        let mut info = MonitorInfo {
            size: std::mem::size_of::<MonitorInfo>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(monitor, &mut info) != 0 {
            let rect = info.monitor;
            list.push((
                RectBox {
                    left: rect.left,
                    top: rect.top,
                    right: rect.right,
                    bottom: rect.bottom,
                },
                info.flags & MONITORINFOF_PRIMARY != 0,
            ));
        }
        1
    }

    /// Every monitor, primary first. The index is the target id suffix.
    fn monitors() -> Vec<(RectBox, bool)> {
        let mut list: Vec<(RectBox, bool)> = Vec::new();
        unsafe {
            EnumDisplayMonitors(
                0,
                std::ptr::null(),
                Some(collect_monitor),
                &mut list as *mut Vec<(RectBox, bool)> as isize,
            );
        }
        // Stable order: primary first, then left to right, top to bottom.
        list.sort_by(|a, b| {
            b.1.cmp(&a.1)
                .then(a.0.left.cmp(&b.0.left))
                .then(a.0.top.cmp(&b.0.top))
        });
        list
    }

    fn monitor_title(index: usize, rect: &RectBox, primary: bool) -> String {
        format!(
            "Entire screen {}{} ({}×{})",
            index + 1,
            if primary { ", main display" } else { "" },
            rect.right - rect.left,
            rect.bottom - rect.top
        )
    }

    pub fn targets() -> Result<Vec<ControlTarget>, String> {
        let mut list: Vec<ControlTarget> = Vec::new();
        unsafe {
            EnumWindows(Some(collect), &mut list as *mut Vec<ControlTarget> as isize);
        }
        list.sort_by(|a, b| a.process.to_lowercase().cmp(&b.process.to_lowercase()).then(a.title.cmp(&b.title)));
        // Whole monitors come first: like a remote-desktop tool, they let the
        // controller use every application, not just one window.
        let mut screens: Vec<ControlTarget> = monitors()
            .iter()
            .enumerate()
            .map(|(index, (rect, primary))| ControlTarget {
                id: format!("{}{}", super::DESKTOP_PREFIX, index),
                title: monitor_title(index, rect, *primary),
                process: super::DESKTOP_PROCESS.to_string(),
                minimized: false,
            })
            .collect();
        screens.append(&mut list);
        Ok(screens)
    }

    /// The top-level window under a screen point belongs to Meldrift itself.
    /// A controller must never operate the host's Meldrift: it could approve
    /// other players, change settings or read private messages.
    fn own_window_at(point: Point) -> bool {
        unsafe {
            let hit = WindowFromPoint(point);
            if hit == 0 {
                return false;
            }
            let root = GetAncestor(hit, GA_ROOT);
            is_own_window(if root == 0 { hit } else { root })
        }
    }

    fn is_own_window(hwnd: Hwnd) -> bool {
        unsafe {
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            pid != 0 && pid == GetCurrentProcessId()
        }
    }

    /// Maps a 0..=65535 position on the shared picture to screen pixels.
    fn to_screen(rect: &RectBox, x: u32, y: u32) -> Point {
        let width = (rect.right - rect.left).max(1) as i64;
        let height = (rect.bottom - rect.top).max(1) as i64;
        Point {
            x: rect.left + ((x.min(0xFFFF) as i64 * (width - 1)) / 0xFFFF) as i32,
            y: rect.top + ((y.min(0xFFFF) as i64 * (height - 1)) / 0xFFFF) as i32,
        }
    }

    /// An absolute `SendInput` move to a screen pixel, normalised over the
    /// whole virtual desktop so every monitor is reachable.
    fn absolute_move(point: Point) -> Input {
        let (vx, vy, vw, vh) = unsafe {
            (
                GetSystemMetrics(SM_XVIRTUALSCREEN),
                GetSystemMetrics(SM_YVIRTUALSCREEN),
                GetSystemMetrics(SM_CXVIRTUALSCREEN).max(2),
                GetSystemMetrics(SM_CYVIRTUALSCREEN).max(2),
            )
        };
        let nx = (((point.x - vx) as i64 * 0xFFFF) / (vw as i64 - 1)).clamp(0, 0xFFFF) as i32;
        let ny = (((point.y - vy) as i64 * 0xFFFF) / (vh as i64 - 1)).clamp(0, 0xFFFF) as i32;
        mouse_input(
            nx,
            ny,
            0,
            MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
        )
    }

    /// The client area of a window in screen pixels.
    fn client_rect(hwnd: Hwnd) -> Option<RectBox> {
        unsafe {
            let mut client = Rect::default();
            if GetClientRect(hwnd, &mut client) == 0 {
                return None;
            }
            let mut top_left = Point { x: client.left, y: client.top };
            let mut bottom_right = Point { x: client.right, y: client.bottom };
            if ClientToScreen(hwnd, &mut top_left) == 0 || ClientToScreen(hwnd, &mut bottom_right) == 0 {
                return None;
            }
            if bottom_right.x <= top_left.x || bottom_right.y <= top_left.y {
                return None;
            }
            Some(RectBox {
                left: top_left.x,
                top: top_left.y,
                right: bottom_right.x,
                bottom: bottom_right.y,
            })
        }
    }

    /// Brings the approved window to the front. Windows refuses a plain
    /// `SetForegroundWindow` from a background process, so the call is made
    /// while attached to the current foreground thread's input queue, the
    /// documented way an application hands focus to a window it owns a grant
    /// for. Returns true once the window really is in front.
    fn bring_to_front(hwnd: Hwnd) -> bool {
        if foreground_is(hwnd) {
            return true;
        }
        unsafe {
            if IsIconic(hwnd) != 0 {
                ShowWindow(hwnd, SW_RESTORE);
            }
            let foreground = GetForegroundWindow();
            let mut pid = 0u32;
            let their_thread = if foreground != 0 {
                GetWindowThreadProcessId(foreground, &mut pid)
            } else {
                0
            };
            let our_thread = GetCurrentThreadId();
            let attached = their_thread != 0
                && their_thread != our_thread
                && AttachThreadInput(our_thread, their_thread, 1) != 0;
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            if attached {
                AttachThreadInput(our_thread, their_thread, 0);
            }
        }
        for _ in 0..8 {
            if foreground_is(hwnd) {
                return true;
            }
            std::thread::sleep(Duration::from_millis(15));
        }
        foreground_is(hwnd)
    }

    fn foreground_is(hwnd: Hwnd) -> bool {
        unsafe { GetForegroundWindow() == hwnd }
    }

    ///
    /// Confine the real cursor to the armed window's client area.
    ///
    /// Relative mouse movement moves the *system* cursor, so without this a
    /// controller could drag it onto another monitor and the next click would
    /// land in whatever window is there (the reported "input appeared in
    /// Discord" failure). Clipping is the Windows-supported way to guarantee
    /// that a remote pointer cannot leave the window the host approved.
    /// Returns false when the rectangle could not be resolved, in which case the
    /// call is harmless and the per-frame foreground check still applies.
    fn clip_cursor_to(hwnd: Hwnd) -> bool {
        unsafe {
            let mut client = Rect::default();
            if GetClientRect(hwnd, &mut client) == 0 {
                return false;
            }
            if client.right <= client.left || client.bottom <= client.top {
                return false;
            }
            let mut top_left = Point {
                x: client.left,
                y: client.top,
            };
            let mut bottom_right = Point {
                x: client.right,
                y: client.bottom,
            };
            if ClientToScreen(hwnd, &mut top_left) == 0 || ClientToScreen(hwnd, &mut bottom_right) == 0 {
                return false;
            }
            let rect = Rect {
                left: top_left.x,
                top: top_left.y,
                right: bottom_right.x,
                bottom: bottom_right.y,
            };
            let clipped = ClipCursor(&rect) != 0;
            if clipped {
                CURSOR_CLIPPED.store(true, std::sync::atomic::Ordering::SeqCst);
            }
            clipped
        }
    }

    /// Set when Meldrift confines the cursor. `GetClipCursor` cannot tell us:
    /// it succeeds with the whole screen when nothing is clipped, and the old
    /// check compared its success value the wrong way, so the idle unclip never
    /// ran and the host's mouse stayed trapped in the game.
    static CURSOR_CLIPPED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

    /// Releases the clip. The host's cursor is never confined unless a grant is
    /// actively injecting input into an armed window.
    fn unclip_cursor() {
        CURSOR_CLIPPED.store(false, std::sync::atomic::Ordering::SeqCst);
        unsafe {
            ClipCursor(std::ptr::null());
        }
    }

    fn cursor_is_clipped() -> bool {
        CURSOR_CLIPPED.load(std::sync::atomic::Ordering::SeqCst)
    }

    fn check_target(hwnd: Hwnd) -> Result<(), String> {
        unsafe {
            if IsWindow(hwnd) == 0 {
                return Err("The game window closed.".into());
            }
            if IsIconic(hwnd) != 0 {
                return Err("The game window was minimised.".into());
            }
            if !foreground_is(hwnd) {
                return Err("The game window is no longer in the foreground.".into());
            }
        }
        Ok(())
    }

    pub fn arm(app: &tauri::AppHandle, id: &str, system_keys: bool) -> Result<ArmedTarget, String> {
        if let Some(index) = id.trim().strip_prefix(super::DESKTOP_PREFIX) {
            return arm_desktop(index, system_keys, true);
        }
        let target = arm_window(id, true)?;
        let hwnd: Hwnd = target
            .id
            .parse()
            .map_err(|_| "That window is not available.".to_string())?;
        let generation = {
            let guard = match state().lock() {
                Ok(guard) => guard,
                Err(poison) => poison.into_inner(),
            };
            guard.armed.as_ref().map(|armed| armed.generation).unwrap_or(0)
        };
        watch(app.clone(), hwnd, generation);
        Ok(target)
    }

    /// Arms a whole monitor. Nothing is focused and the cursor is not
    /// confined: the controller works the host's desktop like a remote-desktop
    /// tool. Meldrift's own windows stay protected (see `inject`), Windows lock
    /// still revokes, and Ctrl+Alt+F12 still stops everything.
    fn arm_desktop(index: &str, system_keys: bool, require_session: bool) -> Result<ArmedTarget, String> {
        let index: usize = index
            .parse()
            .map_err(|_| "That screen is not available.".to_string())?;
        let list = monitors();
        let (rect, primary) = list
            .get(index)
            .copied()
            .ok_or_else(|| "That screen is no longer connected.".to_string())?;
        let id = format!("{}{}", super::DESKTOP_PREFIX, index);
        let title = monitor_title(index, &rect, primary);
        let mut guard = match state().lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        if require_session && (!crate::session::supported() || crate::session::is_locked()) {
            release_all(&mut guard);
            return Err("Windows is locked. Remote control can be granted after you unlock.".into());
        }
        release_all(&mut guard);
        retry_stuck(&mut guard);
        guard.generation += 1;
        guard.armed = Some(Armed {
            hwnd: 0,
            title: title.clone(),
            process: super::DESKTOP_PROCESS.to_string(),
            generation: guard.generation,
            paused: false,
            desktop: Some((id.clone(), rect)),
            system_keys,
        });
        guard.last_inject = Some(Instant::now());
        drop(guard);
        // A window grant may have confined the cursor; a screen grant never does.
        unclip_cursor();
        Ok(ArmedTarget {
            id,
            title,
            process: super::DESKTOP_PROCESS.to_string(),
            paused: false,
        })
    }

    /// Arms without the Tauri watchdog; used by the native verification test.
    /// `require_session` is false only for the native verification test, which
    /// runs without the Windows session monitor.
    fn arm_window(id: &str, require_session: bool) -> Result<ArmedTarget, String> {
        let hwnd: Hwnd = id
            .trim()
            .parse()
            .map_err(|_| "That window is not available.".to_string())?;
        unsafe {
            if IsWindow(hwnd) == 0 {
                return Err("That window is no longer open.".into());
            }
            let title = title_of(hwnd);
            if title.trim().is_empty() || is_cloaked(hwnd) {
                return Err("That window cannot be focused. Pick another window.".into());
            }
            if !bring_to_front(hwnd) {
                return Err(
                    "Windows did not let Meldrift focus that window. Click the game first, then arm it again."
                        .into(),
                );
            }

            let process = process_of(hwnd);
            {
                let mut guard = match state().lock() {
                    Ok(guard) => guard,
                    Err(poison) => poison.into_inner(),
                };
                // Re-check under the control mutex. `control_arm` checked
                // before `SetForegroundWindow` and a 150 ms wait; a lock in that
                // gap must not leave a grant armed into the unlock. The session
                // side sets the locked flag before it calls `lock()`, and
                // `lock()` needs this mutex, so either we see the flag here or
                // `lock()` runs after us and disarms what we set.
                if require_session
                    && (!crate::session::supported() || crate::session::is_locked())
                {
                    release_all(&mut guard);
                    return Err(
                        "Windows locked while the window was being armed. Arm it again after you unlock."
                            .into(),
                    );
                }
                release_all(&mut guard);
                retry_stuck(&mut guard);
                guard.generation += 1;
                guard.armed = Some(Armed {
                    hwnd,
                    title: title.clone(),
                    process: process.clone(),
                    generation: guard.generation,
                    paused: false,
                    desktop: None,
                    system_keys: false,
                });
                // Arming itself is activity: the idle unclip timer starts here,
                // not before, so the cursor is not freed between arm and the
                // first batch.
                guard.last_inject = Some(Instant::now());
            }
            clip_cursor_to(hwnd);

            Ok(ArmedTarget {
                id: hwnd.to_string(),
                title,
                process,
                paused: false,
            })
        }
    }

    pub fn armed() -> Option<ArmedTarget> {
        let guard = match state().lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        guard.armed.as_ref().map(|armed| ArmedTarget {
            id: armed_id(armed),
            title: armed.title.clone(),
            process: armed.process.clone(),
            paused: armed.paused,
        })
    }

    fn armed_id(armed: &Armed) -> String {
        match &armed.desktop {
            Some((id, _)) => id.clone(),
            None => armed.hwnd.to_string(),
        }
    }

    /// Losing focus pauses injection and releases held keys. Closing or
    /// minimising the window disarms it and invalidates the grant.
    fn watch(app: tauri::AppHandle, hwnd: Hwnd, generation: u64) {
        std::thread::spawn(move || loop {
            std::thread::sleep(Duration::from_millis(super::WATCHDOG_INTERVAL_MS));
            let paused = {
                let guard = match state().lock() {
                    Ok(guard) => guard,
                    Err(poison) => poison.into_inner(),
                };
                match &guard.armed {
                    Some(armed) if armed.generation == generation => armed.paused,
                    _ => return,
                }
            };
            // The verdict below is computed from the same facts for symmetry
            // with the unit tests; the branches act on it explicitly.
            let exists = unsafe { IsWindow(hwnd) != 0 };
            let iconic = exists && unsafe { IsIconic(hwnd) != 0 };
            let foreground = !paused && exists && !iconic && foreground_is(hwnd);
            let verdict = super::target_verdict(true, paused, exists, iconic, foreground);
            if verdict == super::TargetVerdict::Ok {
                // A controller can vanish without revoking (crash, network cut
                // with the socket still open). Confining the host's cursor is
                // only justified while input is actually flowing, so free it
                // after a short silence; the next batch re-confines it.
                let idle = {
                    let guard = match state().lock() {
                        Ok(guard) => guard,
                        Err(poison) => poison.into_inner(),
                    };
                    match guard.last_inject {
                        Some(at) => at.elapsed() >= super::UNCLIP_AFTER_IDLE,
                        // Reserved but never injected: nothing to confine yet.
                        None => true,
                    }
                };
                if idle && cursor_is_clipped() {
                    unclip_cursor();
                }
                continue;
            }
            if verdict == super::TargetVerdict::Idle {
                continue;
            }
            if verdict == super::TargetVerdict::ShouldInvalidate {
                let closed = unsafe { IsWindow(hwnd) == 0 };
                let current = {
                    let mut guard = match state().lock() {
                        Ok(guard) => guard,
                        Err(poison) => poison.into_inner(),
                    };
                    let current = guard
                        .armed
                        .as_ref()
                        .map(|armed| armed.generation == generation)
                        .unwrap_or(false);
                    if current {
                        release_all(&mut guard);
                        guard.armed = None;
                        guard.generation += 1;
                    }
                    current
                };
                if current {
                    // Nothing is armed any more, so the cursor must be free.
                    unclip_cursor();
                    emit(
                        &app,
                        "control://invalidated",
                        if closed {
                            "The game window closed."
                        } else {
                            "The game window was minimised."
                        },
                    );
                }
                return;
            }
            if !foreground_is(hwnd) {
                let paused_now = {
                    let mut guard = match state().lock() {
                        Ok(guard) => guard,
                        Err(poison) => poison.into_inner(),
                    };
                    let current = matches!(
                        &guard.armed,
                        Some(armed) if armed.generation == generation && !armed.paused
                    );
                    if current {
                        release_all(&mut guard);
                        if let Some(armed) = guard.armed.as_mut() {
                            armed.paused = true;
                        }
                    }
                    current
                };
                if paused_now {
                    // Freeing the cursor is what stops remote movement from
                    // wandering into another application while paused.
                    unclip_cursor();
                    emit(
                        &app,
                        "control://paused",
                        "The game lost focus, so input paused and held keys were released.",
                    );
                }
            }
        });
    }

    pub fn resume() -> Result<ArmedTarget, String> {
        let hwnd = {
            let mut guard = match state().lock() {
                Ok(guard) => guard,
                Err(poison) => poison.into_inner(),
            };
            match guard.armed.as_mut() {
                // A screen grant has no window to bring back; it never pauses.
                Some(armed) if armed.desktop.is_some() => {
                    armed.paused = false;
                    return Ok(ArmedTarget {
                        id: armed_id(armed),
                        title: armed.title.clone(),
                        process: armed.process.clone(),
                        paused: false,
                    });
                }
                Some(armed) => armed.hwnd,
                None => return Err("No control target is armed.".into()),
            }
        };
        if unsafe { IsWindow(hwnd) == 0 || IsIconic(hwnd) != 0 } {
            return Err("The game window is no longer available.".into());
        }
        if !bring_to_front(hwnd) {
            return Err(
                "Windows did not let Meldrift focus the game. Click the game, then resume."
                    .into(),
            );
        }
        let resumed = {
            let mut guard = match state().lock() {
                Ok(guard) => guard,
                Err(poison) => poison.into_inner(),
            };
            // Resume is activity too: the idle unclip window restarts here.
            guard.last_inject = Some(Instant::now());
            match guard.armed.as_mut() {
                Some(armed) => {
                    armed.paused = false;
                    Some((
                        armed.hwnd,
                        ArmedTarget {
                            id: armed.hwnd.to_string(),
                            title: armed.title.clone(),
                            process: armed.process.clone(),
                            paused: false,
                        },
                    ))
                }
                None => None,
            }
        };
        match resumed {
            Some((hwnd, target)) => {
                // Resuming re-confines the cursor to the game.
                clip_cursor_to(hwnd);
                Ok(target)
            }
            None => Err("No control target is armed.".into()),
        }
    }

    fn key_input(scan: u16, vk: u16, extended: bool, down: bool) -> Input {
        // Both codes: the scan code is what games and raw-input APIs read, the
        // virtual key is what TranslateMessage needs to produce a character.
        let mut flags = 0;
        if extended {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        if !down {
            flags |= KEYEVENTF_KEYUP;
        }
        Input {
            kind: INPUT_KEYBOARD,
            data: InputUnion {
                ki: KeyboardInput {
                    vk,
                    scan,
                    flags,
                    time: 0,
                    extra_info: 0,
                },
            },
        }
    }

    fn mouse_input(dx: i32, dy: i32, data: u32, flags: u32) -> Input {
        Input {
            kind: INPUT_MOUSE,
            data: InputUnion {
                mi: MouseInput {
                    dx,
                    dy,
                    mouse_data: data,
                    flags,
                    time: 0,
                    extra_info: 0,
                },
            },
        }
    }

    unsafe fn dispatch(inputs: &[Input]) -> Result<(), String> {
        if inputs.is_empty() {
            return Ok(());
        }
        let sent = SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<Input>() as i32,
        );
        if sent != inputs.len() as u32 {
            return Err(
                "Windows rejected the input. If the game runs as administrator, Meldrift must run at the same level."
                    .into(),
            );
        }
        Ok(())
    }

    /// Drains the held-key/button bookkeeping into the release events that must
    /// be injected. Split out so the "nothing stays held" guarantee is testable
    /// without calling `SendInput` on the developer's desktop.
    fn take_release_inputs(state: &mut State) -> Vec<Input> {
        release_inputs(std::mem::take(&mut state.held))
    }

    /// The key-up/button-up events that release everything in `held`.
    fn release_inputs(held: Held) -> Vec<Input> {
        let mut inputs: Vec<Input> = Vec::new();
        for (scan, (vk, extended)) in held.keys {
            inputs.push(key_input(scan, vk, extended, false));
        }
        for button in held.buttons {
            let flags = match button {
                1 => MOUSEEVENTF_LEFTUP,
                2 => MOUSEEVENTF_RIGHTUP,
                3 => MOUSEEVENTF_MIDDLEUP,
                _ => continue,
            };
            inputs.push(mouse_input(0, 0, 0, flags));
        }
        inputs
    }

    /// Releases every key/button Meldrift pressed. Runs on revoke, target loss,
    /// emergency stop, stream stop, sign-out and application shutdown.
    fn release_all(state: &mut State) {
        let held = state.held.clone();
        let inputs = take_release_inputs(state);
        if unsafe { dispatch(&inputs) }.is_err() {
            remember_stuck(state, held);
        }
    }

    /// Records releases Windows refused so they can be retried later.
    fn remember_stuck(state: &mut State, held: Held) {
        state.stuck.keys.extend(held.keys);
        state.stuck.buttons.extend(held.buttons);
    }

    /// Re-sends refused releases. Anything still refused stays recorded.
    fn retry_stuck(state: &mut State) {
        if state.stuck.keys.is_empty() && state.stuck.buttons.is_empty() {
            return;
        }
        let stuck = std::mem::take(&mut state.stuck);
        let inputs = release_inputs(stuck.clone());
        if unsafe { dispatch(&inputs) }.is_err() {
            state.stuck = stuck;
        }
    }

    pub fn retry_stuck_releases() {
        let mut guard = match state().lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        retry_stuck(&mut guard);
    }

    /// Invalidates the armed target and releases held input in one step. Used by
    /// a Windows lock; the generation bump makes any frame that was already in
    /// flight fail the next armed/focus check, including after unlock.
    fn disarm(state: &mut State) -> (bool, Vec<Input>) {
        let had_armed = state.armed.is_some();
        let releases = take_release_inputs(state);
        state.armed = None;
        state.generation += 1;
        (had_armed, releases)
    }

    pub fn end() {
        unclip_cursor();
        let mut guard = match state().lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        release_all(&mut guard);
        guard.armed = None;
        guard.generation += 1;
    }

    /// Emitted when a window grant comes back to the front by itself, so the
    /// host's UI and the room stop showing "paused".
    fn emit_resumed() {
        if let Ok(slot) = app_handle().lock() {
            if let Some(app) = slot.as_ref() {
                emit(app, "control://resumed", "The game is back in front; input resumed.");
            }
        }
    }

    /// A window grant whose window lost focus is brought back to the front by
    /// the controller's next input, instead of staying paused until the host
    /// clicks Resume. Input still only ever goes to the approved window: if
    /// Windows will not hand it focus, nothing is sent.
    fn refocus_window_grant() -> Result<(), String> {
        let (hwnd, generation, paused) = {
            let guard = match state().lock() {
                Ok(guard) => guard,
                Err(poison) => poison.into_inner(),
            };
            match &guard.armed {
                Some(armed) if armed.desktop.is_none() => (armed.hwnd, armed.generation, armed.paused),
                _ => return Ok(()),
            }
        };
        if !paused && foreground_is(hwnd) {
            return Ok(());
        }
        if unsafe { IsWindow(hwnd) == 0 } {
            return Err("The game window closed.".into());
        }
        if !bring_to_front(hwnd) {
            return Err(
                "The shared window is behind another window on the host's PC and Windows would not bring it forward. The host needs to click it once."
                    .into(),
            );
        }
        let resumed = {
            let mut guard = match state().lock() {
                Ok(guard) => guard,
                Err(poison) => poison.into_inner(),
            };
            match guard.armed.as_mut() {
                Some(armed) if armed.generation == generation => {
                    let was_paused = armed.paused;
                    armed.paused = false;
                    was_paused
                }
                _ => return Err("No control target is armed.".into()),
            }
        };
        clip_cursor_to(hwnd);
        if resumed {
            emit_resumed();
        }
        Ok(())
    }

    pub fn inject(batch: &InputBatch) -> Result<(), String> {
        refocus_window_grant()?;

        let mut guard = match state().lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        let (hwnd, desktop, system_keys) = match &guard.armed {
            Some(armed) if armed.desktop.is_some() => (
                0,
                armed.desktop.as_ref().map(|(_, rect)| *rect),
                armed.system_keys,
            ),
            Some(armed) if !armed.paused => (armed.hwnd, None, false),
            Some(_) => return Err("Remote input is paused until the host resumes.".into()),
            None => return Err("No control target is armed.".into()),
        };
        if let Some(reason) = super::blocked_key(batch, system_keys) {
            return Err(reason.to_string());
        }
        if desktop.is_none() {
            check_target(hwnd)?;
        }
        // Chord checks are stateful: Alt may have gone down in an earlier batch.
        let alt_held = guard
            .held
            .keys
            .values()
            .any(|(vk, _)| matches!(*vk, 0x12 | 0xA4 | 0xA5));
        let ctrl_held = guard
            .held
            .keys
            .values()
            .any(|(vk, _)| matches!(*vk, 0x11 | 0xA2 | 0xA3));
        let shift_held = guard
            .held
            .keys
            .values()
            .any(|(vk, _)| matches!(*vk, 0x10 | 0xA0 | 0xA1));
        // Entire-screen grants may use system shortcuts when the host allowed
        // them; window grants never may, since they would leave the window.
        if !system_keys {
            if let Some(reason) = super::blocked_chord(batch, alt_held, ctrl_held, shift_held) {
                return Err(reason.to_string());
            }
        }
        if desktop.is_none() && !cursor_is_clipped() {
            // Another application can clear the clip at any time; re-asserting
            // it is cheap and keeps remote movement inside the approved window.
            clip_cursor_to(hwnd);
        }

        let mut inputs: Vec<Input> = Vec::new();
        // Held bookkeeping is applied only after Windows accepted the batch. If
        // dispatch fails, nothing was pressed, so nothing may be recorded as
        // held: otherwise a later release_all would send key-ups for keys that
        // were never down (and the UI would claim a phantom held key).
        let mut pressed_keys: Vec<(u16, u16, bool)> = Vec::new();
        let mut released_keys: Vec<u16> = Vec::new();
        let mut pressed_buttons: Vec<u8> = Vec::new();
        let mut released_buttons: Vec<u8> = Vec::new();
        let mut protected = false;

        // Where the pointer will be once this batch's movement is applied.
        let mut pointer: Option<Point> = None;
        if let Some(to) = batch.to {
            let area = match desktop {
                Some(rect) => Some(rect),
                None => client_rect(hwnd),
            };
            if let Some(area) = area {
                let point = to_screen(&area, to.x, to.y);
                inputs.push(absolute_move(point));
                pointer = Some(point);
            }
        }
        for movement in &batch.moves {
            if movement.dx != 0 || movement.dy != 0 {
                inputs.push(mouse_input(
                    movement.dx,
                    movement.dy,
                    0,
                    MOUSEEVENTF_MOVE,
                ));
                pointer = None;
            }
        }
        // On an entire-screen grant the controller may click anywhere except
        // the host's own Meldrift window.
        let presses_blocked = desktop.is_some()
            && batch.buttons.iter().any(|button| button.down)
            && {
                let point = pointer.unwrap_or_else(|| {
                    let mut current = Point::default();
                    unsafe { GetCursorPos(&mut current) };
                    current
                });
                own_window_at(point)
            };
        for button in &batch.buttons {
            if button.down && presses_blocked {
                protected = true;
                continue;
            }
            let flags = match (button.button, button.down) {
                (1, true) => MOUSEEVENTF_LEFTDOWN,
                (1, false) => MOUSEEVENTF_LEFTUP,
                (2, true) => MOUSEEVENTF_RIGHTDOWN,
                (2, false) => MOUSEEVENTF_RIGHTUP,
                (3, true) => MOUSEEVENTF_MIDDLEDOWN,
                (3, false) => MOUSEEVENTF_MIDDLEUP,
                _ => continue,
            };
            inputs.push(mouse_input(0, 0, 0, flags));
            if button.down {
                pressed_buttons.push(button.button);
            } else {
                released_buttons.push(button.button);
            }
        }
        if batch.wheel != 0 {
            inputs.push(mouse_input(
                0,
                0,
                batch.wheel as u32,
                MOUSEEVENTF_WHEEL,
            ));
        }
        // Typing goes to the foreground window; on a screen grant that must
        // not be the host's Meldrift. Releases always go through.
        let keys_blocked = desktop.is_some()
            && batch.keys.iter().any(|key| key.down)
            && is_own_window(unsafe { GetForegroundWindow() });
        for key in &batch.keys {
            if key.down && keys_blocked {
                protected = true;
                continue;
            }
            inputs.push(key_input(
                key.scan as u16,
                key.vk as u16,
                key.extended,
                key.down,
            ));
            if key.down {
                pressed_keys.push((key.scan as u16, key.vk as u16, key.extended));
            } else {
                released_keys.push(key.scan as u16);
            }
        }

        unsafe { dispatch(&inputs)? };
        for (scan, vk, extended) in pressed_keys {
            guard.held.keys.insert(scan, (vk, extended));
        }
        for scan in released_keys {
            guard.held.keys.remove(&scan);
        }
        for button in pressed_buttons {
            guard.held.buttons.insert(button);
        }
        for button in released_buttons {
            guard.held.buttons.remove(&button);
        }
        guard.last_inject = Some(Instant::now());
        if protected {
            return Err(PROTECTED_WINDOW.into());
        }
        Ok(())
    }

    const PROTECTED_WINDOW: &str =
        "The host's Meldrift window is protected: remote clicks and typing cannot reach it.";

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn focus_watchdog_verdicts_are_explicit() {
            use super::super::{target_verdict, TargetVerdict};
            assert_eq!(
                target_verdict(true, false, true, false, true),
                TargetVerdict::Ok
            );
            // Another window took focus: pause and release instead of injecting.
            assert_eq!(
                target_verdict(true, false, true, false, false),
                TargetVerdict::ShouldPause
            );
            assert_eq!(
                target_verdict(true, false, false, false, false),
                TargetVerdict::ShouldInvalidate
            );
            assert_eq!(
                target_verdict(true, false, true, true, false),
                TargetVerdict::ShouldInvalidate
            );
            assert_eq!(
                target_verdict(true, true, true, false, false),
                TargetVerdict::Idle
            );
            assert_eq!(
                target_verdict(false, false, true, false, true),
                TargetVerdict::Idle
            );
        }

        /// The reported failure was input reaching another application during a
        /// burst. Injection is gated per frame by the foreground check, and a
        /// focus loss latches `paused`; these assertions pin that sequence down.
        #[test]
        fn a_focus_change_latches_the_burst_until_the_host_resumes() {
            use super::super::{target_verdict, TargetVerdict};

            // Frames inside the window keep flowing.
            let mut paused = false;
            for _ in 0..5 {
                assert_eq!(
                    target_verdict(true, paused, true, false, true),
                    TargetVerdict::Ok
                );
            }
            // The game loses focus mid-burst: the first check pauses and releases.
            assert_eq!(
                target_verdict(true, paused, true, false, false),
                TargetVerdict::ShouldPause
            );
            paused = true;
            // Even if focus flickers back to the game, queued frames stay refused
            // until an explicit resume clears the latch.
            for foreground in [false, true, false, true] {
                assert_eq!(
                    target_verdict(true, paused, true, false, foreground),
                    TargetVerdict::Idle
                );
            }
            paused = false;
            assert_eq!(
                target_verdict(true, paused, true, false, true),
                TargetVerdict::Ok
            );
        }

        /// Revoke, pause, emergency stop and shutdown all funnel through
        /// `release_all`; nothing may stay held afterwards.
        #[test]
        fn lock_disarms_the_grant_and_releases_held_input() {
            let mut state = State::default();
            state.armed = Some(Armed {
                hwnd: 1,
                title: "Game".into(),
                process: "game.exe".into(),
                generation: 1,
                paused: false,
                desktop: None,
                system_keys: false,
            });
            state.generation = 1;
            state.held.keys.insert(0x11, (0x57, false));
            state.held.buttons.insert(1);

            let (had_armed, releases) = disarm(&mut state);
            assert!(had_armed);
            assert_eq!(releases.len(), 2);
            assert!(state.armed.is_none());
            assert_eq!(state.generation, 2);
            assert!(state.held.keys.is_empty());
            assert!(state.held.buttons.is_empty());

            // A second lock notification must not claim a grant still exists.
            let (had_armed, releases) = disarm(&mut state);
            assert!(!had_armed);
            assert!(releases.is_empty());
            assert_eq!(state.generation, 3);
        }

        /// A release Windows refused during a lock must be kept for retry, and
        /// repeated refusals must merge rather than overwrite.
        #[test]
        fn refused_releases_are_kept_for_retry() {
            let mut state = State::default();
            let mut first = Held::default();
            first.keys.insert(0x11, (0x57, false));
            first.buttons.insert(1);
            remember_stuck(&mut state, first);

            let mut second = Held::default();
            second.keys.insert(0x1E, (0x41, false));
            remember_stuck(&mut state, second);

            assert_eq!(state.stuck.keys.len(), 2);
            assert!(state.stuck.buttons.contains(&1));
            assert_eq!(release_inputs(state.stuck.clone()).len(), 3);
            // Recording stuck releases never touches live held input.
            assert!(state.held.keys.is_empty());
        }

        #[test]
        fn releasing_drains_every_held_key_and_button() {
            let mut state = State::default();
            state.held.keys.insert(0x11, (0x57, false));
            state.held.keys.insert(0x1E, (0x41, false));
            state.held.buttons.insert(1);
            state.held.buttons.insert(3);

            let inputs = take_release_inputs(&mut state);
            assert_eq!(inputs.len(), 4);
            assert!(state.held.keys.is_empty());
            assert!(state.held.buttons.is_empty());

            // A second call has nothing left to release.
            assert!(take_release_inputs(&mut state).is_empty());
        }

        #[test]
        fn rejects_unknown_or_oversized_input() {
            let mut batch = InputBatch::default();
            batch.keys.push(super::super::KeyInput {
                scan: 0,
                vk: 0x41,
                extended: false,
                down: true,
            });
            assert!(super::super::validate_batch(&batch).is_err());

            let batch = InputBatch {
                moves: vec![super::super::MoveInput { dx: 9_000, dy: 1 }],
                ..Default::default()
            };
            assert!(super::super::validate_batch(&batch).is_err());

            let batch = InputBatch {
                buttons: vec![super::super::ButtonInput { button: 9, down: true }],
                ..Default::default()
            };
            assert!(super::super::validate_batch(&batch).is_err());
        }

        /// Real `SendInput` verification against an application that logs what
        /// it receives. Ignored by default because it opens a window and moves
        /// the real cursor; run it explicitly on an interactive desktop.
        #[test]
        #[ignore = "opens a real window and injects OS-level input"]
        fn injects_keyboard_and_mouse_into_a_real_window() {
            use std::process::{Command, Stdio};

            let dir = std::env::temp_dir().join("meldrift-m5-input-check");
            std::fs::create_dir_all(&dir).expect("temp dir");
            let log = dir.join("events.log");
            let script = dir.join("target.ps1");
            let _ = std::fs::remove_file(&log);

            std::fs::write(
                &script,
                r#"param($LogPath)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$form = New-Object System.Windows.Forms.Form
$form.Text = 'Meldrift Input Target'
$form.StartPosition = 'Manual'
$form.Location = New-Object System.Drawing.Point(0, 0)
$form.Width = 1100
$form.Height = 800
$tb = New-Object System.Windows.Forms.TextBox
$tb.Dock = 'Top'
$tb.Font = New-Object System.Drawing.Font('Consolas', 20)
$form.Controls.Add($tb)
$tb.Add_KeyDown({ param($s, $e) Add-Content -Path $LogPath -Value "keydown:$($e.KeyCode)" })
$tb.Add_KeyUp({ param($s, $e) Add-Content -Path $LogPath -Value "keyup:$($e.KeyCode)" })
$tb.Add_TextChanged({ $codes = ($tb.Text.ToCharArray() | ForEach-Object { [int]$_ }) -join ','; [System.IO.File]::AppendAllText($LogPath, "text:$($tb.Text) codes:$codes" + [Environment]::NewLine, [System.Text.Encoding]::UTF8) })
$form.Add_MouseMove({ param($s, $e) Add-Content -Path $LogPath -Value "mousemove:$($e.X),$($e.Y)" })
$form.Add_MouseDown({ param($s, $e) Add-Content -Path $LogPath -Value "mousedown:$($e.Button)" })
$form.Add_MouseWheel({ param($s, $e) Add-Content -Path $LogPath -Value "wheel:$($e.Delta)" })
$form.Add_Shown({ $form.Activate(); $tb.Focus() })
Add-Content -Path $LogPath -Value "ready layout=$([System.Windows.Forms.InputLanguage]::CurrentInputLanguage.Culture.Name) culture=$((Get-Culture).Name)"
[System.Windows.Forms.Application]::Run($form)
"#,
            )
            .expect("script");

            let mut child = Command::new("powershell")
                .args([
                    "-NoProfile",
                    "-STA",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    script.to_str().unwrap(),
                    log.to_str().unwrap(),
                ])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .expect("start target app");

            let hwnd = (0..60)
                .find_map(|_| {
                    std::thread::sleep(Duration::from_millis(150));
                    targets().ok().and_then(|list| {
                        list.into_iter()
                            .find(|target| target.title.contains("Meldrift Input Target"))
                            .map(|target| target.id)
                    })
                })
                .expect("target window did not appear");

            let armed = arm_window(&hwnd, false).expect("arm target");
            assert!(armed.title.contains("Meldrift Input Target"));
            std::thread::sleep(Duration::from_millis(250));

            // Put the pointer inside the test window so clicks/wheel land on it.
            let point = [560i32, 400i32];
            unsafe {
                SetCursorPos(point[0], point[1]);
            }
            std::thread::sleep(Duration::from_millis(150));

            // "meldrift" in set-1 scan codes.
            for (scan, vk) in [
                (0x32u32, 0x4Du32),
                (0x12, 0x45),
                (0x26, 0x4C),
                (0x20, 0x44),
                (0x13, 0x52),
                (0x17, 0x49),
                (0x21, 0x46),
                (0x14, 0x54),
            ] {
                inject(&InputBatch {
                    keys: vec![super::super::KeyInput {
                        scan,
                        vk,
                        extended: false,
                        down: true,
                    }],
                    ..Default::default()
                })
                .expect("key down");
                std::thread::sleep(Duration::from_millis(15));
                inject(&InputBatch {
                    keys: vec![super::super::KeyInput {
                        scan,
                        vk,
                        extended: false,
                        down: false,
                    }],
                    ..Default::default()
                })
                .expect("key up");
                std::thread::sleep(Duration::from_millis(15));
            }

            inject(&InputBatch {
                moves: vec![super::super::MoveInput { dx: 30, dy: 10 }],
                ..Default::default()
            })
            .expect("move");
            inject(&InputBatch {
                buttons: vec![super::super::ButtonInput {
                    button: 1,
                    down: true,
                }],
                ..Default::default()
            })
            .expect("click down");
            inject(&InputBatch {
                buttons: vec![super::super::ButtonInput {
                    button: 1,
                    down: false,
                }],
                ..Default::default()
            })
            .expect("click up");
            inject(&InputBatch {
                wheel: 120,
                ..Default::default()
            })
            .expect("wheel");

            std::thread::sleep(Duration::from_millis(700));
            end();
            let _ = child.kill();
            let _ = child.wait();

            let events = std::fs::read_to_string(&log).unwrap_or_default();
            eprintln!("target log:\n{events}");
            // The target PC's keyboard layout decides which characters these
            // physical keys produce, so verify the received key count and the
            // translated text rather than assuming a US layout.
            assert!(
                events.matches("keydown:").count() >= 8,
                "keyboard presses missing: {events}"
            );
            assert!(
                events.matches("keyup:").count() >= 8,
                "key releases missing: {events}"
            );
            assert!(
                events.lines().any(|line| line.contains("codes:")
                    && line
                        .split("codes:")
                        .nth(1)
                        .map(|codes| codes.split(',').count() >= 8)
                        .unwrap_or(false)),
                "translated text missing: {events}"
            );
            assert!(events.contains("mousedown:Left"), "mouse click missing: {events}");
            assert!(events.contains("mousemove:"), "mouse movement missing: {events}");
            assert!(events.contains("wheel:120"), "wheel missing: {events}");
        }
    }
}

#[cfg(test)]
mod rule_tests {
    use super::{blocked_chord, blocked_key, validate_batch, InputBatch, KeyInput};

    /// The blocklist lives here, not in the renderer, so these rules hold even
    /// when the client is modified. They run on every platform.
    #[test]
    fn blocked_keys_and_chords_are_refused() {
        let key = |vk: u32, down: bool| KeyInput {
            scan: 0x39,
            vk,
            extended: false,
            down,
        };

        // On a window grant, Windows-key shortcuts, F11/F12 and PrintScreen
        // never reach SendInput. An entire-screen grant with system shortcuts
        // allowed lets them through, like a remote-desktop tool. A key-up is
        // never blocked, so nothing can stay held.
        for vk in [0x5Bu32, 0x5C, 0x7A, 0x7B, 0x2C] {
            let batch = InputBatch {
                keys: vec![key(vk, true)],
                ..Default::default()
            };
            assert!(validate_batch(&batch).is_ok());
            assert!(blocked_key(&batch, false).is_some(), "vk {vk:#x} must be blocked");
            assert!(blocked_key(&batch, true).is_none(), "vk {vk:#x} allowed with system keys");
            let release = InputBatch {
                keys: vec![key(vk, false)],
                ..Default::default()
            };
            assert!(blocked_key(&release, false).is_none());
        }

        // Absolute pointer positions are bounded.
        let outside = InputBatch {
            to: Some(super::AbsoluteInput { x: 70_000, y: 10 }),
            ..Default::default()
        };
        assert!(validate_batch(&outside).is_err());
        let inside = InputBatch {
            to: Some(super::AbsoluteInput { x: 65_535, y: 0 }),
            ..Default::default()
        };
        assert!(validate_batch(&inside).is_ok());

        // One batch: Alt down then Tab down.
        let alt_tab = InputBatch {
            keys: vec![key(0xA4, true), key(0x09, true)],
            ..Default::default()
        };
        assert!(validate_batch(&alt_tab).is_ok());
        assert!(blocked_chord(&alt_tab, false, false, false).is_some());

        // Alt already held from an earlier batch: a lone Tab is still refused.
        let tab = InputBatch {
            keys: vec![key(0x09, true)],
            ..Default::default()
        };
        assert!(blocked_chord(&tab, true, false, false).is_some());

        // Ctrl+Shift+Esc, including when the modifiers arrive first.
        let esc = InputBatch {
            keys: vec![key(0x1B, true)],
            ..Default::default()
        };
        assert!(blocked_chord(&esc, false, true, true).is_some());

        // Ordinary typing and mouse work are untouched.
        let typing = InputBatch {
            keys: vec![key(0x57, true)],
            ..Default::default()
        };
        assert!(validate_batch(&typing).is_ok());
        assert!(blocked_chord(&typing, false, false, false).is_none());
    }
}

#[cfg(all(test, not(windows)))]
mod platform_tests {
    use super::{target_verdict, TargetVerdict};

    #[test]
    fn focus_rules_hold_on_every_platform() {
        assert_eq!(target_verdict(true, false, true, false, true), TargetVerdict::Ok);
        assert_eq!(
            target_verdict(true, false, true, false, false),
            TargetVerdict::ShouldPause
        );
        assert_eq!(
            target_verdict(true, false, true, true, true),
            TargetVerdict::ShouldInvalidate
        );
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{ArmedTarget, ControlTarget, InputBatch};

    pub fn init(_app: &tauri::AppHandle) {}
    pub fn shutdown() {}
    pub fn panic_release() {}
    pub fn lock(_reason: &str) {}
    pub fn retry_stuck_releases() {}

    pub fn targets() -> Result<Vec<ControlTarget>, String> {
        Err("Remote control is Windows-only in this build.".into())
    }

    pub fn arm(_app: &tauri::AppHandle, _id: &str, _system_keys: bool) -> Result<ArmedTarget, String> {
        Err("Remote control is Windows-only in this build.".into())
    }

    pub fn armed() -> Option<ArmedTarget> {
        None
    }

    pub fn cursor_hidden() -> bool {
        false
    }

    pub fn resume() -> Result<ArmedTarget, String> {
        Err("Remote control is Windows-only in this build.".into())
    }

    pub fn end() {}

    pub fn inject(_batch: &InputBatch) -> Result<(), String> {
        Err("Remote control is Windows-only in this build.".into())
    }
}
