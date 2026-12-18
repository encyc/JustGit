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
pub mod provider;
pub mod settings;
pub mod sim;
pub mod terminal;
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
            commands::init_repository,
            commands::clone_repository,
            commands::search_commits,
            commands::get_file_history,
            commands::get_blame,
            commands::get_reflog,
            commands::compare_refs,
            commands::get_compare_file_diff,
            commands::list_tags,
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
            commands::get_commit_to_worktree_diff,
            commands::restore_file_from_commit,
            commands::revert_file_in_commit,
            commands::reveal_in_finder,
            commands::get_worktree_file_content,
            commands::get_commit_file_content,
            commands::get_commit_message,
            commands::get_stash_diff,
            commands::get_local_config,
            commands::get_remote_urls,
            commands::get_rebase_steps,
            commands::export_patch,
            commands::pick_patch_files,
            commands::get_recent_commit_messages,
            commands::add_ignore_entry,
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
            commands::run_terminal_command,
            commands::apply_hunk_patch,
            commands::terminal_spawn,
            commands::terminal_write,
            commands::terminal_resize,
            commands::terminal_kill,
            commands::github::gh_status,
            commands::github::gh_auth_status,
            commands::github::gh_auth_login,
            commands::github::gh_auth_cancel,
            commands::github::gh_auth_logout,
            commands::github::gh_auth_switch,
            commands::provider::repo_info,
            commands::provider::pr_list,
            commands::provider::pr_for_branch,
            commands::provider::pr_view,
            commands::provider::pr_diff,
            commands::provider::pr_prefill,
            commands::provider::pr_create,
            commands::provider::pr_comment,
            commands::provider::pr_resolve_thread,
            commands::provider::pr_review,
            commands::provider::pr_merge,
            commands::provider::pr_close,
            commands::provider::pr_reopen,
            commands::provider::pr_ready,
            commands::provider::provider_credentials,
            commands::provider::provider_save_token,
            commands::provider::provider_clear_token,
            commands::provider::provider_test_token,
            commands::provider::open_external,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
