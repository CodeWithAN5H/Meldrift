// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    meldrift_setup_lib::run(None, meldrift_setup_lib::Kind::Uninstall);
}
