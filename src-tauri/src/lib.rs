pub mod cli_explain;
pub mod conflict;
pub mod exec;
pub mod git;
pub mod models;
pub mod sim;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
