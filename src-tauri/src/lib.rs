//! Plumo: point it at a folder of spreadsheets, ask a question, get a dashboard.

mod commands;
mod clipboard;
mod engine;
mod excel;
mod generate;
mod local;
mod prompt;
mod providers;
mod smallplan;
mod spec;
mod store;
mod util;
mod watch;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_local_data_dir()?;
            app.manage(commands::AppState::new(data_dir)?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::copy_chart,
            commands::save_settings,
            commands::connection_status,
            commands::codex_sign_in,
            commands::save_claude_key,
            commands::remove_claude_key,
            commands::open_folder,
            commands::refresh_folder,
            commands::current_folder,
            commands::generate_dashboard,
            commands::list_dashboards,
            commands::open_dashboard,
            commands::delete_dashboard,
            commands::data_location,
            commands::preview_table,
            commands::run_widget,
            commands::remove_widget,
            commands::undo_dashboard,
            commands::rename_dashboard,
            commands::duplicate_dashboard,
            commands::pin_dashboard,
            commands::save_text_file,
            commands::watch_folder,
            commands::local_status,
            commands::install_local,
            commands::cancel_local_install,
            commands::remove_local,
        ])
        .build(tauri::generate_context!())
        .expect("error while starting Plumo")
        .run(|app, event| {
            // The private AI's engine must not outlive Plumo.
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app.try_state::<commands::AppState>() {
                    state.local.stop_now();
                }
            }
        });
}
