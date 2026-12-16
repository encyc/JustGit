pub mod cherrypick;
pub mod cli_explain;
pub mod commands;
pub mod conflict;
pub mod exec;
pub mod git;
pub mod github;
pub mod i18n;
pub mod log;
pub mod models;
pub mod ops;
pub mod settings;
pub mod sim;
pub mod watcher;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let app_data = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("justgit"));
            app.manage(commands::AppState::new(app_data));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::pick_repository_folder,
            commands::get_settings,
            commands::get_settings_path,
            commands::save_settings,
            commands::check_git_version,
            commands::open_repository,
            commands::get_repo_snapshot,
            commands::get_worktree_status,
            commands::get_file_diff,
            commands::get_commit_files,
            commands::get_commit_diff,
            commands::get_worktree_file_content,
            commands::get_commit_file_content,
            commands::explain_git_operation,
            commands::simulate_plan,
            commands::apply_plan,
            commands::get_conflicts,
            commands::get_conflict_stages,
            commands::resolve_conflict_file,
            commands::continue_plan,
            commands::abort_current_step,
            commands::rollback_whole_plan,
            commands::analyze_cherry_pick,
            commands::find_cherry_pick_equivalents,
            commands::query_cli_logs,
            commands::github::gh_status,
            commands::github::gh_auth_status,
            commands::github::gh_auth_login,
            commands::github::gh_auth_cancel,
            commands::github::gh_auth_logout,
            commands::github::gh_auth_switch,
            commands::github::gh_repo_info,
            commands::github::gh_pr_list,
            commands::github::gh_pr_for_branch,
            commands::github::gh_pr_view,
            commands::github::gh_pr_diff,
            commands::github::gh_pr_prefill,
            commands::github::gh_pr_create,
            commands::github::gh_pr_comment,
            commands::github::gh_pr_resolve_thread,
            commands::github::gh_pr_review,
            commands::github::gh_pr_merge,
            commands::github::gh_pr_close,
            commands::github::gh_pr_reopen,
            commands::github::gh_pr_ready,
            commands::github::open_external,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
