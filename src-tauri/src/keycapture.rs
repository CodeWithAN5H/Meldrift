//! Controller-side keyboard capture.
//!
//! While this player controls someone else's PC, system shortcuts (the Windows
//! key, Win+D, Alt+Tab, Alt+Esc, Ctrl+Esc, Alt+F4…) belong to the host. A web
//! view cannot keep them: Windows acts on them before the page sees a key, so
//! the Start menu opened on the controller's own PC, Meldrift lost focus and
//! input paused. A low-level keyboard hook sees every key first. While capture
//! is on and a Meldrift window is in the foreground, it takes each key away
//! from Windows and hands it to the page, which forwards it over the control
//! channel like any other key.
//!
//! Ctrl+Alt+Shift+P pauses or resumes control from the keyboard, even while
//! everything else is captured.
//!
//! Limits: Ctrl+Alt+Del and Win+L are handled by Windows' secure desktop and
//! cannot be captured by any application.

use std::collections::HashSet;

use serde::Serialize;

/// The pause/resume chord is Ctrl+Alt+Shift+P.
pub const PAUSE_VK: u32 = 0x50;

const VK_LSHIFT: u32 = 0xA0;
const VK_RSHIFT: u32 = 0xA1;
const VK_LCONTROL: u32 = 0xA2;
const VK_RCONTROL: u32 = 0xA3;
const VK_LMENU: u32 = 0xA4;
const VK_RMENU: u32 = 0xA5;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Modifiers {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
}

/// What the hook does with one key event.
#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    /// Windows handles the key as usual.
    Pass,
    /// Taken from Windows and sent to the page for the host.
    Forward,
    /// The pause/resume chord: taken from Windows and not sent to the host.
    Toggle,
    /// Taken from Windows silently (the release of the chord key).
    Swallow,
}

/// The key the page receives.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
pub struct NativeKey {
    pub vk: u32,
    pub scan: u32,
    pub extended: bool,
    pub down: bool,
}

/// The hook's bookkeeping. Kept free of Win32 so its rules are testable.
#[derive(Default)]
pub struct Capture {
    /// A control session is running: the pause chord is listened for.
    armed: bool,
    /// Keys are being taken from Windows and forwarded to the host.
    capturing: bool,
    /// Keys whose press was forwarded. Their release must be forwarded (and
    /// kept from Windows) too, even after capture stops, or the host keeps the
    /// key down and this PC sees a release for a press it never had.
    forwarded: HashSet<u32>,
    /// Keys whose press was swallowed without forwarding (the chord key).
    silent: HashSet<u32>,
}

impl Capture {
    pub fn set(&mut self, armed: bool, capturing: bool) {
        self.armed = armed;
        self.capturing = armed && capturing;
    }

    pub fn is_armed(&self) -> bool {
        self.armed
    }

    fn forwarded_modifiers(&self) -> Modifiers {
        let held = |a: u32, b: u32| self.forwarded.contains(&a) || self.forwarded.contains(&b);
        Modifiers {
            ctrl: held(VK_LCONTROL, VK_RCONTROL),
            alt: held(VK_LMENU, VK_RMENU),
            shift: held(VK_LSHIFT, VK_RSHIFT),
        }
    }

    /// `physical` is the modifier state Windows knows about; it is only used
    /// while keys are not captured (captured modifiers never reach Windows).
    pub fn decide(
        &mut self,
        vk: u32,
        down: bool,
        foreground_is_ours: bool,
        physical: Modifiers,
    ) -> Verdict {
        if !down {
            if self.silent.remove(&vk) {
                return Verdict::Swallow;
            }
            if self.forwarded.remove(&vk) {
                return Verdict::Forward;
            }
            return Verdict::Pass;
        }
        if !self.armed || !foreground_is_ours {
            return Verdict::Pass;
        }
        let modifiers = if self.capturing {
            self.forwarded_modifiers()
        } else {
            physical
        };
        if vk == PAUSE_VK && modifiers.ctrl && modifiers.alt && modifiers.shift {
            self.silent.insert(vk);
            return Verdict::Toggle;
        }
        if !self.capturing {
            return Verdict::Pass;
        }
        self.forwarded.insert(vk);
        Verdict::Forward
    }
}

#[cfg(windows)]
mod platform {
    use super::{Capture, Modifiers, NativeKey, Verdict};
    use std::sync::mpsc::{channel, Sender};
    use std::sync::{Mutex, OnceLock};
    use tauri::Emitter;

    const WH_KEYBOARD_LL: i32 = 13;
    const WM_KEYDOWN: usize = 0x0100;
    const WM_KEYUP: usize = 0x0101;
    const WM_SYSKEYDOWN: usize = 0x0104;
    const WM_SYSKEYUP: usize = 0x0105;
    const WM_QUIT: u32 = 0x0012;
    const LLKHF_EXTENDED: u32 = 0x01;
    const LLKHF_INJECTED: u32 = 0x10;
    const VK_SHIFT: i32 = 0x10;
    const VK_CONTROL: i32 = 0x11;
    const VK_MENU: i32 = 0x12;

    #[repr(C)]
    struct KbdLlHook {
        vk_code: u32,
        scan_code: u32,
        flags: u32,
        time: u32,
        extra_info: usize,
    }

    #[repr(C)]
    #[derive(Default)]
    struct Msg {
        hwnd: isize,
        message: u32,
        w_param: usize,
        l_param: isize,
        time: u32,
        x: i32,
        y: i32,
        private: u32,
    }

    type HookProc = unsafe extern "system" fn(i32, usize, isize) -> isize;

    #[link(name = "user32")]
    extern "system" {
        fn SetWindowsHookExW(id: i32, proc: HookProc, module: isize, thread: u32) -> isize;
        fn UnhookWindowsHookEx(hook: isize) -> i32;
        fn CallNextHookEx(hook: isize, code: i32, w_param: usize, l_param: isize) -> isize;
        fn GetMessageW(msg: *mut Msg, hwnd: isize, min: u32, max: u32) -> i32;
        fn PostThreadMessageW(thread: u32, msg: u32, w_param: usize, l_param: isize) -> i32;
        fn GetForegroundWindow() -> isize;
        fn GetWindowThreadProcessId(hwnd: isize, pid: *mut u32) -> u32;
        fn GetAsyncKeyState(vk: i32) -> i16;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(name: *const u16) -> isize;
        fn GetCurrentProcessId() -> u32;
        fn GetCurrentThreadId() -> u32;
    }

    enum Event {
        Key(NativeKey),
        Toggle,
    }

    struct Hook {
        thread: u32,
    }

    fn capture() -> &'static Mutex<Capture> {
        static CAPTURE: OnceLock<Mutex<Capture>> = OnceLock::new();
        CAPTURE.get_or_init(|| Mutex::new(Capture::default()))
    }

    fn hook() -> &'static Mutex<Option<Hook>> {
        static HOOK: OnceLock<Mutex<Option<Hook>>> = OnceLock::new();
        HOOK.get_or_init(|| Mutex::new(None))
    }

    fn events() -> &'static Mutex<Option<Sender<Event>>> {
        static EVENTS: OnceLock<Mutex<Option<Sender<Event>>>> = OnceLock::new();
        EVENTS.get_or_init(|| Mutex::new(None))
    }

    /// The hook handle, read by the hook procedure on the hook thread.
    static HOOK_HANDLE: std::sync::atomic::AtomicIsize = std::sync::atomic::AtomicIsize::new(0);

    fn foreground_is_ours() -> bool {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd == 0 {
                return false;
            }
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, &mut pid);
            pid == GetCurrentProcessId()
        }
    }

    fn physical_modifiers() -> Modifiers {
        let down = |vk: i32| unsafe { (GetAsyncKeyState(vk) as u16 & 0x8000) != 0 };
        Modifiers {
            ctrl: down(VK_CONTROL),
            alt: down(VK_MENU),
            shift: down(VK_SHIFT),
        }
    }

    /// Runs for every key on the system while the hook is installed, so it does
    /// as little as possible: one uncontended lock and a channel send.
    unsafe extern "system" fn hook_proc(code: i32, w_param: usize, l_param: isize) -> isize {
        let handle = HOOK_HANDLE.load(std::sync::atomic::Ordering::Relaxed);
        if code < 0 || l_param == 0 {
            return CallNextHookEx(handle, code, w_param, l_param);
        }
        let info = &*(l_param as *const KbdLlHook);
        // Input injected by software (including Meldrift's own host injector)
        // is never captured.
        if info.flags & LLKHF_INJECTED != 0 {
            return CallNextHookEx(handle, code, w_param, l_param);
        }
        let down = match w_param {
            WM_KEYDOWN | WM_SYSKEYDOWN => true,
            WM_KEYUP | WM_SYSKEYUP => false,
            _ => return CallNextHookEx(handle, code, w_param, l_param),
        };
        // A key the wire format cannot carry is left to Windows.
        if info.scan_code == 0 || info.scan_code > 0xff || info.vk_code > 0xfe {
            return CallNextHookEx(handle, code, w_param, l_param);
        }
        let verdict = {
            let mut guard = match capture().lock() {
                Ok(guard) => guard,
                Err(poison) => poison.into_inner(),
            };
            // Only touch Win32 state when a decision can depend on it.
            let ours = down && guard.is_armed() && foreground_is_ours();
            let physical = if ours { physical_modifiers() } else { Modifiers::default() };
            guard.decide(info.vk_code, down, ours, physical)
        };
        let event = match verdict {
            Verdict::Pass => return CallNextHookEx(handle, code, w_param, l_param),
            Verdict::Swallow => return 1,
            Verdict::Toggle => Event::Toggle,
            Verdict::Forward => Event::Key(NativeKey {
                vk: info.vk_code,
                scan: info.scan_code,
                extended: info.flags & LLKHF_EXTENDED != 0,
                down,
            }),
        };
        if let Ok(guard) = events().lock() {
            if let Some(sender) = guard.as_ref() {
                let _ = sender.send(event);
            }
        }
        1
    }

    fn start_hook(app: &tauri::AppHandle) {
        let mut slot = match hook().lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        if slot.is_some() {
            return;
        }
        let (sender, receiver) = channel::<Event>();
        if let Ok(mut guard) = events().lock() {
            *guard = Some(sender);
        }
        // Emitting to the web view can take a moment; the hook thread must
        // never wait on it, so a separate thread delivers the events.
        let emitter = app.clone();
        std::thread::spawn(move || {
            while let Ok(event) = receiver.recv() {
                match event {
                    Event::Key(key) => {
                        let _ = emitter.emit("control://key", key);
                    }
                    Event::Toggle => {
                        let _ = emitter.emit("control://pause-toggle", ());
                    }
                }
            }
        });
        let (ready_tx, ready_rx) = channel::<u32>();
        std::thread::spawn(move || unsafe {
            let handle = SetWindowsHookExW(WH_KEYBOARD_LL, hook_proc, GetModuleHandleW(std::ptr::null()), 0);
            if handle == 0 {
                let _ = ready_tx.send(0);
                return;
            }
            HOOK_HANDLE.store(handle, std::sync::atomic::Ordering::Relaxed);
            let _ = ready_tx.send(GetCurrentThreadId());
            // Low-level hooks are called on this thread's message loop.
            let mut msg = Msg::default();
            while GetMessageW(&mut msg, 0, 0, 0) > 0 {}
            UnhookWindowsHookEx(handle);
            HOOK_HANDLE.store(0, std::sync::atomic::Ordering::Relaxed);
        });
        if let Ok(thread) = ready_rx.recv() {
            if thread != 0 {
                *slot = Some(Hook { thread });
            }
        }
    }

    fn stop_hook() {
        let mut slot = match hook().lock() {
            Ok(guard) => guard,
            Err(poison) => poison.into_inner(),
        };
        if let Some(hook) = slot.take() {
            unsafe {
                PostThreadMessageW(hook.thread, WM_QUIT, 0, 0);
            }
        }
        if let Ok(mut guard) = events().lock() {
            // Dropping the sender ends the emitter thread.
            *guard = None;
        }
    }

    /// The hook is installed only while a control session runs, so the rest
    /// of the time no keystroke on this PC passes through Meldrift.
    pub fn set(app: &tauri::AppHandle, armed: bool, capturing: bool) -> Result<bool, String> {
        {
            let mut guard = match capture().lock() {
                Ok(guard) => guard,
                Err(poison) => poison.into_inner(),
            };
            guard.set(armed, capturing);
        }
        if armed {
            start_hook(app);
            let installed = hook().lock().map(|slot| slot.is_some()).unwrap_or(false);
            if !installed {
                return Err("System shortcuts could not be captured on this PC.".into());
            }
            Ok(true)
        } else {
            stop_hook();
            Ok(false)
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn set(_app: &tauri::AppHandle, _armed: bool, _capturing: bool) -> Result<bool, String> {
        Ok(false)
    }
}

/// Turns keyboard capture on or off for a control session. `armed` keeps the
/// pause chord working while capture itself is off (paused, or the window is in
/// the background). Returns whether the hook is installed.
#[tauri::command]
pub fn control_capture_keys(app: tauri::AppHandle, armed: bool, capturing: bool) -> Result<bool, String> {
    platform::set(&app, armed, capturing)
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: u32 = 0x41;
    const LWIN: u32 = 0x5B;
    const TAB: u32 = 0x09;

    fn none() -> Modifiers {
        Modifiers::default()
    }

    #[test]
    fn nothing_is_taken_until_a_session_captures() {
        let mut capture = Capture::default();
        assert_eq!(capture.decide(LWIN, true, true, none()), Verdict::Pass);
        capture.set(true, false);
        assert_eq!(capture.decide(LWIN, true, true, none()), Verdict::Pass);
        assert_eq!(capture.decide(LWIN, false, true, none()), Verdict::Pass);
    }

    #[test]
    fn captured_keys_never_reach_this_pc_and_their_release_follows() {
        let mut capture = Capture::default();
        capture.set(true, true);
        assert_eq!(capture.decide(LWIN, true, true, none()), Verdict::Forward);
        assert_eq!(capture.decide(0x44, true, true, none()), Verdict::Forward); // D
        // Capture stops (pause, window switch) before the keys come up: the
        // releases still go to the host, not to Windows.
        capture.set(true, false);
        assert_eq!(capture.decide(0x44, false, true, none()), Verdict::Forward);
        assert_eq!(capture.decide(LWIN, false, false, none()), Verdict::Forward);
        // A key pressed before capture started is released to Windows.
        assert_eq!(capture.decide(A, false, true, none()), Verdict::Pass);
    }

    #[test]
    fn alt_tab_goes_to_the_host() {
        let mut capture = Capture::default();
        capture.set(true, true);
        assert_eq!(capture.decide(VK_LMENU, true, true, none()), Verdict::Forward);
        assert_eq!(capture.decide(TAB, true, true, none()), Verdict::Forward);
        assert_eq!(capture.decide(TAB, false, true, none()), Verdict::Forward);
        assert_eq!(capture.decide(VK_LMENU, false, true, none()), Verdict::Forward);
    }

    #[test]
    fn another_app_in_front_keeps_its_keys() {
        let mut capture = Capture::default();
        capture.set(true, true);
        assert_eq!(capture.decide(LWIN, true, false, none()), Verdict::Pass);
        assert_eq!(capture.decide(LWIN, false, false, none()), Verdict::Pass);
    }

    #[test]
    fn the_pause_chord_toggles_while_captured() {
        let mut capture = Capture::default();
        capture.set(true, true);
        for vk in [VK_LCONTROL, VK_LMENU, VK_LSHIFT] {
            assert_eq!(capture.decide(vk, true, true, none()), Verdict::Forward);
        }
        assert_eq!(capture.decide(PAUSE_VK, true, true, none()), Verdict::Toggle);
        capture.set(true, false);
        assert_eq!(capture.decide(PAUSE_VK, false, true, none()), Verdict::Swallow);
        // The modifiers' releases stay away from Windows, which never saw them go down.
        for vk in [VK_LCONTROL, VK_LMENU, VK_LSHIFT] {
            assert_eq!(capture.decide(vk, false, true, none()), Verdict::Forward);
        }
    }

    #[test]
    fn the_pause_chord_resumes_while_paused() {
        let mut capture = Capture::default();
        capture.set(true, false);
        let held = Modifiers {
            ctrl: true,
            alt: true,
            shift: true,
        };
        assert_eq!(capture.decide(PAUSE_VK, true, true, held), Verdict::Toggle);
        assert_eq!(capture.decide(PAUSE_VK, false, true, held), Verdict::Swallow);
        // P alone is an ordinary key for this PC while paused.
        assert_eq!(capture.decide(PAUSE_VK, true, true, none()), Verdict::Pass);
    }

    #[test]
    fn ending_the_session_stops_listening_for_the_chord() {
        let mut capture = Capture::default();
        capture.set(false, true);
        let held = Modifiers {
            ctrl: true,
            alt: true,
            shift: true,
        };
        assert_eq!(capture.decide(PAUSE_VK, true, true, held), Verdict::Pass);
    }
}
