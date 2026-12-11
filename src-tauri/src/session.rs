//! Windows session lock and sleep handling.
//!
//! Windows posts `WM_WTSSESSION_CHANGE` to a window registered with
//! `WTSRegisterSessionNotification`. A dedicated hidden top-level window with
//! its own message loop receives those notifications without polling or relying
//! on the webview having focus. Power broadcasts are handled on the same window:
//! suspend is treated as a safety lock, and resume re-checks the real session
//! state before declaring the app unlocked.
//!
//! The Rust side never waits for the frontend to clean up remote control. On a
//! lock it disarms the target and releases every held key/button immediately;
//! the webview then stops microphone, camera and screen capture and revokes the
//! server grant. Media capture can only be stopped by the WebView2 process, so
//! that half is event-driven from this same native notification.
//!
//! If registration or the message loop fails, the monitor becomes
//! `Unavailable` and holds the lock state closed. A supervisor retries
//! registration, but recovery only reports the real desktop state; it never
//! restarts media or remote control on its own.

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// Whether the native Windows lock watcher is able to observe session changes.
/// `Starting` is intentionally distinct from `Unavailable`: it is the short
/// registration window and media must not be allowed to start during it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SessionMonitoring {
    Starting,
    Active,
    Unavailable,
    /// Non-Windows builds have no WTS session to monitor. This is not a
    /// Windows safety failure and must not disable that platform's media.
    #[allow(dead_code)]
    NotApplicable,
}

impl Default for SessionMonitoring {
    fn default() -> Self {
        Self::Starting
    }
}

#[derive(Debug, Default)]
pub struct MonitorState {
    health: SessionMonitoring,
    generation: u64,
}

impl MonitorState {
    pub fn health(&self) -> SessionMonitoring {
        self.health
    }

    #[cfg(test)]
    pub fn generation(&self) -> u64 {
        self.generation
    }

    /// Moves to a new health state. Repeating the same state is ignored so a
    /// retry loop does not repeatedly tear down the frontend.
    pub fn set(&mut self, health: SessionMonitoring) -> bool {
        if self.health == health {
            return false;
        }
        self.health = health;
        self.generation += 1;
        true
    }
}

/// The only lock state the rest of the app should read. `generation` makes the
/// transition observable in tests and diagnostics without adding a second
/// lifecycle manager.
#[derive(Debug, Default)]
pub struct LockState {
    locked: bool,
    reason: Option<String>,
    generation: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LockTransition {
    pub locked: bool,
    pub reason: String,
    pub generation: u64,
}

impl LockState {
    /// Applies one notification. Duplicate lock/unlock notifications are
    /// ignored, which is what makes a delayed or repeated WTS event harmless.
    pub fn apply(&mut self, locked: bool, reason: impl Into<String>) -> Option<LockTransition> {
        if self.locked == locked {
            return None;
        }
        self.locked = locked;
        self.reason = Some(reason.into());
        self.generation += 1;
        Some(LockTransition {
            locked,
            reason: self.reason.clone().unwrap_or_default(),
            generation: self.generation,
        })
    }

    /// Forces the safety hold without claiming a Windows transition happened.
    /// Used when monitoring itself fails and the real lock state is unknown.
    pub fn hold(&mut self, reason: impl Into<String>) -> bool {
        let changed = !self.locked;
        self.locked = true;
        self.reason = Some(reason.into());
        if changed {
            self.generation += 1;
        }
        changed
    }

    pub fn locked(&self) -> bool {
        self.locked
    }

    pub fn reason(&self) -> Option<String> {
        self.reason.clone()
    }
}

static STATE: Mutex<LockState> = Mutex::new(LockState {
    locked: false,
    reason: None,
    generation: 0,
});
static MONITOR: Mutex<MonitorState> = Mutex::new(MonitorState {
    health: SessionMonitoring::Starting,
    generation: 0,
});
static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);
// Kept as the compact flag used by control commands; it is derived from the
// monitor state so a starting or retrying monitor can never look supported.
static SUPPORTED: AtomicBool = AtomicBool::new(false);

/// Public status returned to the webview during startup and after a page reload.
/// It is read from the same state the native callbacks write, so a missed event
/// cannot leave the interface believing media is still running.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionLockStatus {
    pub locked: bool,
    pub monitoring: SessionMonitoring,
    pub reason: Option<String>,
    pub supported: bool,
}

pub fn monitoring() -> SessionMonitoring {
    let guard = match MONITOR.lock() {
        Ok(guard) => guard,
        Err(poison) => poison.into_inner(),
    };
    guard.health()
}

fn set_monitoring(health: SessionMonitoring) -> bool {
    let mut guard = match MONITOR.lock() {
        Ok(guard) => guard,
        Err(poison) => poison.into_inner(),
    };
    let changed = guard.set(health);
    SUPPORTED.store(health == SessionMonitoring::Active, Ordering::Relaxed);
    changed
}

pub fn status() -> SessionLockStatus {
    let monitor = monitoring();
    let guard = match STATE.lock() {
        Ok(guard) => guard,
        Err(poison) => poison.into_inner(),
    };
    SessionLockStatus {
        locked: guard.locked(),
        monitoring: monitor,
        reason: guard.reason(),
        supported: monitor == SessionMonitoring::Active,
    }
}

pub fn is_locked() -> bool {
    let guard = match STATE.lock() {
        Ok(guard) => guard,
        Err(poison) => poison.into_inner(),
    };
    guard.locked()
}

/// `true` only while the native lock watcher is actively registered. A
/// starting or failed watcher must keep remote control from arming or injecting.
pub fn supported() -> bool {
    SUPPORTED.load(Ordering::Relaxed)
}

#[tauri::command]
pub fn session_lock_state() -> SessionLockStatus {
    status()
}

pub fn init(app: &tauri::AppHandle) {
    platform::init(app);
}

pub fn announce(app: &tauri::AppHandle) {
    platform::announce(app);
}

pub fn shutdown() {
    SHUTTING_DOWN.store(true, Ordering::SeqCst);
    // Once the watcher stops, nothing observes Windows any more. Hold the
    // safety state so a cancelled close (or a future tray mode) can never keep
    // injecting with a frozen "unlocked" reading.
    if set_monitoring(SessionMonitoring::Unavailable) {
        let mut guard = match STATE.lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        guard.hold("Windows lock monitoring stopped.");
    }
    platform::shutdown();
}

fn emit_status(app: &tauri::AppHandle, reason: Option<String>) {
    use tauri::Emitter;
    let mut state = status();
    if reason.is_some() {
        state.reason = reason;
    }
    let _ = app.emit("system://lock-state", state);
}

/// The watcher could not be established or stopped after being active. This is
/// a safety hold, not an unlocked state: native input is released before the
/// webview sees the event, and the webview tears down every media path.
fn mark_unavailable(app: &tauri::AppHandle, reason: &str) {
    if !set_monitoring(SessionMonitoring::Unavailable) {
        return;
    }
    {
        let mut guard = match STATE.lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        guard.hold(reason);
    }
    crate::control::on_session_lock(reason);
    emit_status(app, Some(reason.to_owned()));
}

/// Registration succeeded. The caller supplies the desktop state read after
/// registration, so recovery emits one coherent active snapshot instead of
/// briefly reporting an intermediate state.
fn mark_active(app: &tauri::AppHandle, locked: bool, reason: &str) {
    if set_monitoring(SessionMonitoring::Active) {
        apply_lock(locked, reason);
        emit_status(app, Some(reason.to_owned()));
    }
}

fn mark_starting() {
    set_monitoring(SessionMonitoring::Starting);
}

#[cfg(not(windows))]
fn mark_not_applicable() {
    set_monitoring(SessionMonitoring::NotApplicable);
}

fn apply_lock(locked: bool, reason: &str) -> bool {
    let changed = {
        let mut guard = match STATE.lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        guard.apply(locked, reason)
    };
    let Some(change) = changed else {
        return false;
    };
    if change.locked {
        // Safety-critical half happens before the event is emitted: no queued
        // frame can survive into an unlock, and every held key is released even
        // if the webview is busy or the page has crashed.
        crate::control::on_session_lock(&change.reason);
    } else {
        // Retry key-ups Windows refused on the secure desktop. Never re-arms.
        crate::control::on_session_unlock();
    }
    true
}

fn transition(app: &tauri::AppHandle, locked: bool, reason: &str) {
    if apply_lock(locked, reason) {
        emit_status(app, Some(reason.to_owned()));
    }
}

fn announce_inner(app: &tauri::AppHandle) {
    use tauri::Emitter;
    let _ = app.emit("system://lock-state", status());
}

#[cfg(windows)]
mod platform {
    use super::{
        announce_inner, mark_active, mark_starting, mark_unavailable, transition, SHUTTING_DOWN,
    };
    use std::ffi::c_void;
    use std::ptr;
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::time::{Duration, Instant};

    type Hwnd = isize;

    const NOTIFY_FOR_THIS_SESSION: u32 = 0;
    const WM_WTSSESSION_CHANGE: u32 = 0x02B1;
    const WTS_SESSION_LOCK: usize = 0x7;
    const WTS_SESSION_UNLOCK: usize = 0x8;

    const WM_POWERBROADCAST: u32 = 0x0218;
    const PBT_APMSUSPEND: usize = 0x0004;
    const PBT_APMRESUMESUSPEND: usize = 0x0007;
    const PBT_APMRESUMEAUTOMATIC: usize = 0x0012;

    const WTS_CURRENT_SESSION: u32 = 0xFFFF_FFFF;
    const WTSSESSION_INFO_EX: u32 = 25;
    const WTS_SESSIONSTATE_LOCK: u32 = 0;
    const WTS_SESSIONSTATE_UNLOCK: u32 = 1;

    const WS_POPUP: u32 = 0x8000_0000;
    const UOI_NAME: i32 = 2;
    const DESKTOP_READOBJECTS: u32 = 0x0001;

    // A private window class. Windows *sends* `WM_POWERBROADCAST` (and, in
    // practice, `WM_WTSSESSION_CHANGE`) straight to the window procedure; they
    // are dispatched inside `GetMessageW` and never returned to the loop. The
    // stock `STATIC` class ignores both, so the class must have its own proc.
    const MONITOR_CLASS: &[u16] = &[
        b'M' as u16,
        b'e' as u16,
        b'l' as u16,
        b'd' as u16,
        b'r' as u16,
        b'i' as u16,
        b'f' as u16,
        b't' as u16,
        b'S' as u16,
        b'e' as u16,
        b's' as u16,
        b's' as u16,
        b'i' as u16,
        b'o' as u16,
        b'n' as u16,
        b'M' as u16,
        b'o' as u16,
        b'n' as u16,
        0,
    ];
    const ERROR_CLASS_ALREADY_EXISTS: u32 = 1410;

    type WndProc = unsafe extern "system" fn(Hwnd, u32, usize, isize) -> isize;

    #[repr(C)]
    struct WndClassExW {
        size: u32,
        style: u32,
        wnd_proc: Option<WndProc>,
        cls_extra: i32,
        wnd_extra: i32,
        instance: isize,
        icon: isize,
        cursor: isize,
        background: isize,
        menu_name: *const u16,
        class_name: *const u16,
        icon_small: isize,
    }

    thread_local! {
        // The window procedure runs on the monitor thread only, so the handle
        // lives in thread-local storage instead of a global.
        static MONITOR_APP: std::cell::RefCell<Option<tauri::AppHandle>> =
            const { std::cell::RefCell::new(None) };
    }
    const WINDOW_NAME: &[u16] = &[
        b'M' as u16,
        b'e' as u16,
        b'l' as u16,
        b'd' as u16,
        b'r' as u16,
        b'i' as u16,
        b'f' as u16,
        b't' as u16,
        b'S' as u16,
        b'e' as u16,
        b's' as u16,
        b's' as u16,
        b'i' as u16,
        b'o' as u16,
        b'n' as u16,
        0,
    ];

    static THREAD_ID: AtomicU32 = AtomicU32::new(0);
    const MONITOR_RETRY: Duration = Duration::from_secs(5);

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
        fn CreateWindowExW(
            ex_style: u32,
            class_name: *const u16,
            window_name: *const u16,
            style: u32,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            parent: Hwnd,
            menu: isize,
            instance: isize,
            param: *mut c_void,
        ) -> Hwnd;
        fn DestroyWindow(hwnd: Hwnd) -> i32;
        fn RegisterClassExW(class: *const WndClassExW) -> u16;
        fn DefWindowProcW(hwnd: Hwnd, message: u32, w_param: usize, l_param: isize) -> isize;
        fn GetMessageW(msg: *mut Msg, hwnd: Hwnd, min: u32, max: u32) -> i32;
        fn TranslateMessage(msg: *const Msg) -> i32;
        fn DispatchMessageW(msg: *const Msg) -> isize;
        fn PostThreadMessageW(thread_id: u32, message: u32, w_param: usize, l_param: isize) -> i32;
        fn OpenInputDesktop(flags: u32, inherit: i32, access: u32) -> isize;
        fn CloseDesktop(desktop: isize) -> i32;
        fn GetUserObjectInformationW(
            object: isize,
            index: i32,
            info: *mut c_void,
            length: u32,
            needed: *mut u32,
        ) -> i32;
    }

    #[link(name = "wtsapi32")]
    extern "system" {
        fn WTSRegisterSessionNotification(hwnd: Hwnd, flags: u32) -> i32;
        fn WTSUnRegisterSessionNotification(hwnd: Hwnd) -> i32;
        fn WTSQuerySessionInformationW(
            server: isize,
            session: u32,
            info_class: u32,
            buffer: *mut *mut u16,
            bytes: *mut u32,
        ) -> i32;
        fn WTSFreeMemory(memory: *mut c_void);
    }

    pub fn init(app: &tauri::AppHandle) {
        SHUTTING_DOWN.store(false, Ordering::Relaxed);
        mark_starting();
        let app = app.clone();
        // Query synchronously before the webview can arm remote control or open
        // the microphone. The watcher repeats this check after registration so
        // a lock between these two points is still caught.
        if current_locked() {
            transition(&app, true, "Windows was already locked when Meldrift started.");
        }
        let thread_app = app.clone();
        let spawned = std::thread::Builder::new()
            .name("meldrift-session-monitor".into())
            .spawn(move || {
                let app = thread_app;
                while !SHUTTING_DOWN.load(Ordering::Relaxed) {
                    if !run_monitor(&app) {
                        break;
                    }
                    if SHUTTING_DOWN.load(Ordering::Relaxed) {
                        break;
                    }
                    mark_unavailable(
                        &app,
                        "Windows lock monitoring stopped. Media and remote control are paused.",
                    );
                    // Retry registration without ever treating the gap as
                    // unlocked. The frontend stays in its explicit safety state
                    // until a fresh active status is observed.
                    let until = Instant::now() + MONITOR_RETRY;
                    while Instant::now() < until && !SHUTTING_DOWN.load(Ordering::Relaxed) {
                        std::thread::sleep(Duration::from_millis(100));
                    }
                }
                THREAD_ID.store(0, Ordering::Relaxed);
            });
        if spawned.is_err() {
            mark_unavailable(
                &app,
                "Windows lock monitoring could not start. Media and remote control are paused.",
            );
        }
    }

    /// Runs one registered watcher. Returns `true` when it failed and should be
    /// retried, or `false` when the application is shutting down cleanly.
    fn run_monitor(app: &tauri::AppHandle) -> bool {
        unsafe {
            if !register_class() {
                eprintln!("[meldrift] Windows session monitor class registration failed");
                return true;
            }
            MONITOR_APP.with(|cell| *cell.borrow_mut() = Some(app.clone()));
            let hwnd = CreateWindowExW(
                0,
                MONITOR_CLASS.as_ptr(),
                WINDOW_NAME.as_ptr(),
                WS_POPUP,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                ptr::null_mut(),
            );
            if hwnd == 0 {
                eprintln!("[meldrift] Windows session notification window failed");
                MONITOR_APP.with(|cell| *cell.borrow_mut() = None);
                return true;
            }
            THREAD_ID.store(win_thread_id(), Ordering::SeqCst);
            // `shutdown()` may have run between the caller's check and the
            // store above; it would then have found no thread to post WM_QUIT to.
            if SHUTTING_DOWN.load(Ordering::SeqCst) {
                DestroyWindow(hwnd);
                THREAD_ID.store(0, Ordering::SeqCst);
                MONITOR_APP.with(|cell| *cell.borrow_mut() = None);
                return false;
            }
            if WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION) == 0 {
                eprintln!("[meldrift] WTSRegisterSessionNotification failed");
                DestroyWindow(hwnd);
                THREAD_ID.store(0, Ordering::SeqCst);
                MONITOR_APP.with(|cell| *cell.borrow_mut() = None);
                return true;
            }
            // Registration can race a lock. Query after registering rather than
            // assuming the pre-registration check is still current.
            let locked = current_locked();
            mark_active(
                app,
                locked,
                if locked {
                    "Windows is locked. Media and remote control are paused."
                } else {
                    "Windows lock monitoring is active. Media stays paused after any interruption."
                },
            );

            let mut message: Msg = std::mem::zeroed();
            loop {
                let result = GetMessageW(&mut message, 0, 0, 0);
                if result <= 0 {
                    break;
                }
                // Session and power notifications are handled in
                // `monitor_proc`; anything posted is dispatched to it too.
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }

            WTSUnRegisterSessionNotification(hwnd);
            DestroyWindow(hwnd);
            THREAD_ID.store(0, Ordering::SeqCst);
            MONITOR_APP.with(|cell| *cell.borrow_mut() = None);
            !SHUTTING_DOWN.load(Ordering::SeqCst)
        }
    }

    pub fn announce(app: &tauri::AppHandle) {
        announce_inner(app);
    }

    pub fn shutdown() {
        let thread_id = THREAD_ID.swap(0, Ordering::SeqCst);
        if thread_id != 0 {
            unsafe {
                PostThreadMessageW(thread_id, 0x0012, 0, 0);
            }
        }
    }

    /// True when the current input desktop is not the normal user desktop.
    /// Used only for startup/sleep-resume, never as a polling loop.
    fn current_locked() -> bool {
        unsafe {
            let mut buffer: *mut u16 = ptr::null_mut();
            let mut bytes: u32 = 0;
            if WTSQuerySessionInformationW(
                0,
                WTS_CURRENT_SESSION,
                WTSSESSION_INFO_EX,
                &mut buffer,
                &mut bytes,
            ) != 0
                && !buffer.is_null()
                && bytes >= 20
            {
                // WTSINFOEXW is Level (4) plus four bytes of padding, then
                // WTSINFOEX_LEVEL1W begins with SessionId (4), SessionState (4)
                // and SessionFlags (4). The union is 8-byte aligned, so reading
                // add(3) would read SessionState instead of the lock flag.
                let level = *(buffer as *const u32);
                let flags = if level == 1 {
                    Some(*(buffer as *const u32).add(4))
                } else {
                    None
                };
                WTSFreeMemory(buffer as *mut c_void);
                if flags == Some(WTS_SESSIONSTATE_LOCK) {
                    return true;
                }
                if flags == Some(WTS_SESSIONSTATE_UNLOCK) {
                    return false;
                }
            } else if !buffer.is_null() {
                WTSFreeMemory(buffer as *mut c_void);
            }
            input_desktop_locked()
        }
    }

    fn input_desktop_locked() -> bool {
        unsafe {
            let desktop = OpenInputDesktop(0, 0, DESKTOP_READOBJECTS);
            if desktop == 0 {
                // A locked Winlogon desktop normally denies this handle. Failing
                // closed is the safe choice at startup and on resume.
                return true;
            }
            let mut name = [0u16; 128];
            let mut needed: u32 = 0;
            let ok = GetUserObjectInformationW(
                desktop,
                UOI_NAME,
                name.as_mut_ptr() as *mut c_void,
                (name.len() * 2) as u32,
                &mut needed,
            );
            CloseDesktop(desktop);
            if ok == 0 {
                return true;
            }
            let len = name.iter().position(|ch| *ch == 0).unwrap_or(name.len());
            let desktop_name = String::from_utf16_lossy(&name[..len]);
            !desktop_name.eq_ignore_ascii_case("Default")
        }
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetCurrentThreadId() -> u32;
        fn GetModuleHandleW(name: *const u16) -> isize;
        fn GetLastError() -> u32;
    }

    /// Registers the monitor class once per process. A retry after a failed
    /// monitor run finds the class already registered, which is fine.
    fn register_class() -> bool {
        unsafe {
            let class = WndClassExW {
                size: std::mem::size_of::<WndClassExW>() as u32,
                style: 0,
                wnd_proc: Some(monitor_proc),
                cls_extra: 0,
                wnd_extra: 0,
                instance: GetModuleHandleW(ptr::null()),
                icon: 0,
                cursor: 0,
                background: 0,
                menu_name: ptr::null(),
                class_name: MONITOR_CLASS.as_ptr(),
                icon_small: 0,
            };
            RegisterClassExW(&class) != 0 || GetLastError() == ERROR_CLASS_ALREADY_EXISTS
        }
    }

    /// Window procedure for the hidden monitor window. Lock, unlock, suspend
    /// and resume all arrive here as sent messages.
    unsafe extern "system" fn monitor_proc(
        hwnd: Hwnd,
        message: u32,
        w_param: usize,
        l_param: isize,
    ) -> isize {
        match message {
            WM_WTSSESSION_CHANGE => {
                with_app(|app| match w_param {
                    WTS_SESSION_LOCK => {
                        transition(app, true, "Windows locked. Media and remote control stopped.");
                    }
                    WTS_SESSION_UNLOCK => {
                        transition(app, false, "Windows unlocked. Media stays paused until you resume it.");
                    }
                    _ => {}
                });
                0
            }
            WM_POWERBROADCAST => {
                with_app(|app| match w_param {
                    PBT_APMSUSPEND => {
                        transition(app, true, "Windows is going to sleep. Media and remote control stopped.");
                    }
                    PBT_APMRESUMEAUTOMATIC | PBT_APMRESUMESUSPEND => {
                        // Resume can land on the lock screen. Only clear the
                        // safety pause when the input desktop is not secure.
                        let locked = current_locked();
                        transition(
                            app,
                            locked,
                            if locked {
                                "Windows resumed on the lock screen. Media stays paused."
                            } else {
                                "Windows resumed. Media stays paused until you resume it."
                            },
                        );
                    }
                    _ => {}
                });
                // TRUE grants any (legacy) suspend query; we never veto sleep.
                1
            }
            _ => DefWindowProcW(hwnd, message, w_param, l_param),
        }
    }

    fn with_app(f: impl FnOnce(&tauri::AppHandle)) {
        // `try_with` guards against a message arriving while thread-locals are
        // being torn down; `try_borrow` against re-entrancy from a nested send.
        let _ = MONITOR_APP.try_with(|cell| {
            if let Ok(slot) = cell.try_borrow() {
                if let Some(app) = slot.as_ref() {
                    f(app);
                }
            }
        });
    }

    fn win_thread_id() -> u32 {
        unsafe { GetCurrentThreadId() }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{announce_inner, mark_not_applicable};

    pub fn init(_app: &tauri::AppHandle) {
        mark_not_applicable();
    }

    pub fn announce(app: &tauri::AppHandle) {
        announce_inner(app);
    }

    pub fn shutdown() {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lock_is_applied_once_and_duplicates_are_ignored() {
        let mut state = LockState::default();
        let first = state.apply(true, "Windows locked.").expect("lock transition");
        assert!(first.locked);
        assert_eq!(first.generation, 1);
        assert!(state.apply(true, "Windows locked again.").is_none());
        assert_eq!(state.locked(), true);
        assert_eq!(state.reason().as_deref(), Some("Windows locked."));
    }

    #[test]
    fn unlock_is_a_distinct_transition_and_never_auto_relocks() {
        let mut state = LockState::default();
        state.apply(true, "locked").expect("lock");
        let unlock = state.apply(false, "unlocked").expect("unlock");
        assert!(!unlock.locked);
        assert_eq!(unlock.generation, 2);
        assert!(state.apply(false, "unlocked again").is_none());
    }

    #[test]
    fn startup_while_locked_starts_in_the_safe_state() {
        let mut state = LockState::default();
        let startup = state.apply(true, "already locked").expect("startup lock");
        assert!(startup.locked);
        assert!(state.locked());
    }

    #[test]
    fn sleep_suspend_and_resume_are_idempotent() {
        let mut state = LockState::default();
        state.apply(true, "suspend").expect("suspend");
        assert!(state.apply(true, "duplicate suspend").is_none());
        state.apply(false, "resume").expect("resume");
        assert!(!state.locked());
    }

    #[test]
    fn registration_failure_at_startup_is_unavailable_not_unlocked() {
        let mut monitor = MonitorState::default();
        assert_eq!(monitor.health(), SessionMonitoring::Starting);
        assert!(monitor.set(SessionMonitoring::Unavailable));
        assert_eq!(monitor.health(), SessionMonitoring::Unavailable);
        assert_eq!(monitor.generation(), 1);
        assert!(!monitor.set(SessionMonitoring::Unavailable));
        assert_eq!(monitor.generation(), 1);
    }

    #[test]
    fn monitor_recovery_is_a_new_active_state_and_does_not_clear_the_safety_hold() {
        let mut monitor = MonitorState::default();
        let mut lock = LockState::default();
        monitor.set(SessionMonitoring::Unavailable);
        assert!(lock.hold("monitoring unavailable"));
        assert!(lock.locked());

        assert!(monitor.set(SessionMonitoring::Active));
        assert_eq!(monitor.health(), SessionMonitoring::Active);
        // Health recovery alone is not an unlock; the real desktop query decides.
        assert!(lock.locked());
        assert!(lock.apply(false, "Windows is unlocked").is_some());
        assert!(!lock.locked());
    }

    #[test]
    fn a_monitoring_hold_is_idempotent_and_never_reports_unlocked() {
        let mut lock = LockState::default();
        assert!(lock.hold("monitoring unavailable"));
        assert!(!lock.hold("still unavailable"));
        assert!(lock.locked());
        assert_eq!(lock.reason().as_deref(), Some("still unavailable"));
    }
}
