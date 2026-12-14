// Prevents an additional console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod payload {
    include!(concat!(env!("OUT_DIR"), "/payload_files.rs"));
}

fn main() {
    meldrift_setup_lib::run(
        Some(meldrift_setup_lib::Payload {
            app_exe: payload::APP_EXE,
            server_exe: payload::SERVER_EXE,
            uninstaller_exe: payload::UNINSTALLER_EXE,
        }),
        meldrift_setup_lib::Kind::Setup,
    );
}
