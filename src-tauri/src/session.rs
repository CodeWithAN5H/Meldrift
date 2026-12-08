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

use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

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
static SUPPORTED: AtomicBool = AtomicBool::new(false);

/// Public status returned to the webview during startup and after a page reload.
/// It is read from the same state the native callbacks write, so a missed event
/// cannot leave the interface believing media is still running.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionLockStatus {
    pub locked: bool,
    pub reason: Option<String>,
    pub supported: bool,
}

pub fn status() -> SessionLockStatus {
    let guard = match STATE.lock() {
        Ok(guard) => guard,
        Err(poison) => poison.into_inner(),
    };
    SessionLockStatus {
        locked: guard.locked(),
        reason: guard.reason(),
        supported: SUPPORTED.load(Ordering::Relaxed),
    }
}

pub fn is_locked() -> bool {
    let guard = match STATE.lock() {
        Ok(guard) => guard,
        Err(poison) => poison.into_inner(),
    };
    guard.locked()
}

/// `true` only when this build can actually observe Windows session changes.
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
    platform::shutdown();
}

fn transition(app: &tauri::AppHandle, locked: bool, reason: &str) {
    use tauri::Emitter;

    let changed = {
        let mut guard = match STATE.lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        guard.apply(locked, reason)
    };
    let Some(change) = changed else {
        return;
    };
    if change.locked {
        // Safety-critical half happens before the event is emitted: no queued
        // frame can survive into an unlock, and every held key is released even
        // if the webview is busy or the page has crashed.
        crate::control::on_session_lock(&change.reason);
    }
    let _ = app.emit(
        "system://lock-state",
        SessionLockStatus {
            locked: change.locked,
            reason: Some(change.reason),
            supported: supported(),
        },
    );
}

fn announce_inner(app: &tauri::AppHandle) {
    use tauri::Emitter;
    let _ = app.emit("system://lock-state", status());
}

#[cfg(windows)]
mod platform {
    use super::{announce_inner, transition, SUPPORTED};
    use std::ffi::c_void;
    use std::ptr;
    use std::sync::atomic::{AtomicU32, Ordering};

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

    const STATIC_CLASS: &[u16] = &[
        b'S' as u16,
        b'T' as u16,
        b'A' as u16,
        b'T' as u16,
        b'I' as u16,
        b'C' as u16,
        0,
    ];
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
        SUPPORTED.store(false, Ordering::Relaxed);
        let app = app.clone();
        // Query synchronously before the webview can arm remote control or open
        // the microphone. The spawned thread below repeats this check after
        // registration so a lock between these two points is still caught.
        if current_locked() {
            transition(&app, true, "Windows was already locked when Meldrift started.");
        }
        std::thread::spawn(move || unsafe {
            let hwnd = CreateWindowExW(
                0,
                STATIC_CLASS.as_ptr(),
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
                SUPPORTED.store(false, Ordering::Relaxed);
                eprintln!("[meldrift] Windows session notifications unavailable");
                return;
            }
            THREAD_ID.store(
                win_thread_id(),
                Ordering::Relaxed,
            );
            if WTSRegisterSessionNotification(hwnd, NOTIFY_FOR_THIS_SESSION) == 0 {
                SUPPORTED.store(false, Ordering::Relaxed);
                eprintln!("[meldrift] WTSRegisterSessionNotification failed");
                DestroyWindow(hwnd);
                return;
            }
            SUPPORTED.store(true, Ordering::Relaxed);

            // A launch while the workstation is already locked must start in
            // the safe state; no unlock event is coming for the initial state.
            if current_locked() {
                transition(&app, true, "Windows was already locked when Meldrift started.");
            }

            let mut message: Msg = std::mem::zeroed();
            loop {
                let result = GetMessageW(&mut message, 0, 0, 0);
                if result <= 0 {
                    break;
                }
                match message.message {
                    WM_WTSSESSION_CHANGE => match message.w_param {
                        WTS_SESSION_LOCK => {
                            transition(&app, true, "Windows locked. Media and remote control stopped.");
                        }
                        WTS_SESSION_UNLOCK => {
                            transition(&app, false, "Windows unlocked. Media stays paused until you resume it.");
                        }
                        _ => {}
                    },
                    WM_POWERBROADCAST => match message.w_param {
                        PBT_APMSUSPEND => {
                            transition(&app, true, "Windows is going to sleep. Media and remote control stopped.");
                        }
                        PBT_APMRESUMEAUTOMATIC | PBT_APMRESUMESUSPEND => {
                            // Resume can land on the lock screen. Only clear the
                            // safety pause when the input desktop is not secure.
                            let locked = current_locked();
                            transition(
                                &app,
                                locked,
                                if locked {
                                    "Windows resumed on the lock screen. Media stays paused."
                                } else {
                                    "Windows resumed. Media stays paused until you resume it."
                                },
                            );
                        }
                        _ => {}
                    },
                    _ => {
                        TranslateMessage(&message);
                        DispatchMessageW(&message);
                    }
                }
            }

            WTSUnRegisterSessionNotification(hwnd);
            DestroyWindow(hwnd);
            SUPPORTED.store(false, Ordering::Relaxed);
            THREAD_ID.store(0, Ordering::Relaxed);
        });
    }

    pub fn announce(app: &tauri::AppHandle) {
        announce_inner(app);
    }

    pub fn shutdown() {
        let thread_id = THREAD_ID.swap(0, Ordering::Relaxed);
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
    }

    fn win_thread_id() -> u32 {
        unsafe { GetCurrentThreadId() }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{announce_inner, SUPPORTED};
    use std::sync::atomic::Ordering;

    pub fn init(_app: &tauri::AppHandle) {
        SUPPORTED.store(false, Ordering::Relaxed);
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
}
