pub mod credential;
pub mod desktop_embed;
pub mod holiday_store;
pub mod reminder_daemon;
pub mod snapshot_store;
pub mod vibrancy;
pub mod window_manager;

use credential::{
    clear_vikunja_credentials, load_vikunja_credentials, save_vikunja_credentials,
};
use holiday_store::{
    get_holiday_subscription, save_holiday_subscription, HolidayStoreState,
};
use snapshot_store::{
    append_vikunja_label, commit_vikunja_mutation, dispatch_vikunja_mutation,
    enqueue_vikunja_create, enqueue_vikunja_delete, enqueue_vikunja_update, get_vikunja_snapshot,
    merge_vikunja_server_snapshot, set_vikunja_snapshot, set_vikunja_sync_status,
    update_vikunja_project, SnapshotStoreState,
};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, RunEvent};
use window_manager::{
    bind_snapped_widgets, clear_reminder_alerts, close_filter_popover, close_task_editor,
    close_widget_window, commit_filter_popover_ready, commit_task_editor_ready, create_new_widget,
    create_widget_window, delete_custom_theme_preset, dismiss_reminder_alert,
    finalize_filter_popover_hide, finalize_reminder_popup_close, finalize_task_editor_hide,
    get_active_reminders, get_editor_context, get_filter_context, get_layout_state,
    get_settings_context, get_sync_leader, get_widget_dock_state, hide_widget_window,
    list_system_fonts, open_external_url, open_settings, open_settings_window, open_task_editor,
    prepare_filter_popover_bounds, preview_global_theme, preview_widget_config,
    reset_all_widgets_to_center, resize_filter_popover, restore_all_widgets,
    save_custom_theme_preset, send_test_reminder, set_all_widgets_pinned, set_widget_popup_state,
    snooze_reminder_alert, start_widget_drag, start_widget_resize, toggle_all_widgets_visibility,
    toggle_filter_popover, unbind_widget_group, update_default_reminders,
    update_editor_preferences, update_general_config, update_global_theme,
    update_notification_config, update_project_colors, update_unified_project_colors,
    update_weather_config, update_widget_config,
    ViewMode, WindowManagerState,
};

fn build_tray_menu(app: &tauri::AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let new_month = MenuItem::with_id(app, "tray_new_month", "新建月视图", true, None::<&str>)?;
    let new_week = MenuItem::with_id(app, "tray_new_week", "新建周视图", true, None::<&str>)?;
    let new_today = MenuItem::with_id(app, "tray_new_today", "新建今日视图", true, None::<&str>)?;
    let new_submenu = Submenu::with_items(
        app,
        "新建浮窗",
        true,
        &[&new_month, &new_week, &new_today],
    )?;

    let show_all = MenuItem::with_id(app, "tray_show_all", "显示所有浮窗", true, None::<&str>)?;
    let hide_all = MenuItem::with_id(app, "tray_hide_all", "隐藏所有浮窗", true, None::<&str>)?;
    let sep1 = PredefinedMenuItem::separator(app)?;

    let pin_all = MenuItem::with_id(app, "tray_pin_all", "锁定所有浮窗", true, None::<&str>)?;
    let unpin_all = MenuItem::with_id(app, "tray_unpin_all", "解锁所有浮窗", true, None::<&str>)?;
    let reset_pos = MenuItem::with_id(app, "tray_reset_pos", "重置浮窗位置", true, None::<&str>)?;
    let sep2 = PredefinedMenuItem::separator(app)?;

    let sync_now = MenuItem::with_id(app, "tray_sync_now", "立即同步", true, None::<&str>)?;
    let open_appearance = MenuItem::with_id(app, "tray_settings_appearance", "外观设置", true, None::<&str>)?;
    let open_general = MenuItem::with_id(app, "tray_settings_general", "常规设置", true, None::<&str>)?;
    let open_notifications = MenuItem::with_id(app, "tray_settings_notifications", "通知设置", true, None::<&str>)?;
    let open_account = MenuItem::with_id(app, "tray_settings_auth", "账号设置", true, None::<&str>)?;
    let sep3 = PredefinedMenuItem::separator(app)?;

    let quit_app = MenuItem::with_id(app, "tray_quit", "退出", true, None::<&str>)?;

    Menu::with_items(
        app,
        &[
            &new_submenu,
            &show_all,
            &hide_all,
            &sep1,
            &pin_all,
            &unpin_all,
            &reset_pos,
            &sep2,
            &sync_now,
            &open_appearance,
            &open_general,
            &open_notifications,
            &open_account,
            &sep3,
            &quit_app,
        ],
    )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            toggle_all_widgets_visibility(app, true);
            if let Some(settings_win) =
                app.get_webview_window(window_manager::SETTINGS_WINDOW_LABEL)
            {
                let _ = settings_win.show();
                let _ = settings_win.set_focus();
            }
            let _ = app.emit("vikunja:trigger-sync", ());
        }))
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_store::Builder::new().build())
        .setup(|app| {
            let handle = app.handle();
            let wm_state = WindowManagerState::load_or_init(handle);
            let snap_state = SnapshotStoreState::load_or_init(handle);
            let holiday_state = HolidayStoreState::load_or_init(handle);
            app.manage(wm_state);
            app.manage(snap_state);
            app.manage(holiday_state);

            restore_all_widgets(handle);
            window_manager::prewarm_aux_windows(handle.clone());
            desktop_embed::start_edge_dock_daemon(handle.clone());
            #[cfg(target_os = "windows")]
            let _ = reminder_daemon::ensure_windows_notification_registration(handle);
            reminder_daemon::start_reminder_daemon(handle.clone());

            let menu = build_tray_menu(handle)?;
            let mut tray_builder = TrayIconBuilder::with_id("vikunja-main-tray")
                .menu(&menu)
                .tooltip("Vikunja 桌面日历与待办浮窗")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "tray_new_month" => {
                        let _ = create_new_widget(app, ViewMode::Month);
                    }
                    "tray_new_week" => {
                        let _ = create_new_widget(app, ViewMode::Week);
                    }
                    "tray_new_today" => {
                        let _ = create_new_widget(app, ViewMode::Today);
                    }
                    "tray_show_all" => {
                        toggle_all_widgets_visibility(app, true);
                    }
                    "tray_hide_all" => {
                        toggle_all_widgets_visibility(app, false);
                    }
                    "tray_pin_all" => {
                        set_all_widgets_pinned(app, true);
                    }
                    "tray_unpin_all" => {
                        set_all_widgets_pinned(app, false);
                    }
                    "tray_reset_pos" => {
                        reset_all_widgets_to_center(app);
                    }
                    "tray_sync_now" => {
                        let _ = app.emit("vikunja:trigger-sync", ());
                    }
                    "tray_settings_appearance" => {
                        let app_c = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = open_settings_window(&app_c, "appearance", None);
                        });
                    }
                    "tray_settings_general" => {
                        let app_c = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = open_settings_window(&app_c, "general", None);
                        });
                    }
                    "tray_settings_notifications" => {
                        let app_c = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = open_settings_window(&app_c, "notifications", None);
                        });
                    }
                    "tray_settings_auth" => {
                        let app_c = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = open_settings_window(&app_c, "auth", None);
                        });
                    }
                    "tray_quit" => {
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_all_widgets_visibility(tray.app_handle(), true);
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(handle)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_layout_state,
            get_widget_dock_state,
            get_settings_context,
            get_sync_leader,
            list_system_fonts,
            preview_global_theme,
            update_global_theme,
            preview_widget_config,
            update_widget_config,
            save_custom_theme_preset,
            delete_custom_theme_preset,
            update_default_reminders,
            update_editor_preferences,
            update_weather_config,
            update_general_config,
            update_notification_config,
            update_project_colors,
            update_unified_project_colors,
            get_active_reminders,
            dismiss_reminder_alert,
            clear_reminder_alerts,
            finalize_reminder_popup_close,
            snooze_reminder_alert,
            send_test_reminder,
            bind_snapped_widgets,
            unbind_widget_group,
            set_widget_popup_state,
            start_widget_drag,
            start_widget_resize,
            open_task_editor,
            commit_task_editor_ready,
            finalize_task_editor_hide,
            get_editor_context,
            close_task_editor,
            toggle_filter_popover,
            prepare_filter_popover_bounds,
            commit_filter_popover_ready,
            finalize_filter_popover_hide,
            resize_filter_popover,
            get_filter_context,
            close_filter_popover,
            open_external_url,
            create_widget_window,
            hide_widget_window,
            close_widget_window,
            open_settings,
            save_vikunja_credentials,
            load_vikunja_credentials,
            clear_vikunja_credentials,
            get_vikunja_snapshot,
            set_vikunja_snapshot,
            set_vikunja_sync_status,
            enqueue_vikunja_create,
            enqueue_vikunja_update,
            enqueue_vikunja_delete,
            commit_vikunja_mutation,
            merge_vikunja_server_snapshot,
            append_vikunja_label,
            update_vikunja_project,
            dispatch_vikunja_mutation,
            get_holiday_subscription,
            save_holiday_subscription,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|_app_handle, event| {
        if let RunEvent::ExitRequested { code, api, .. } = event {
            // 关闭最后一个窗口或隐藏全部浮窗时不退出，仅由托盘“彻底退出程序”传入 code = Some(0) 时退出
            if code.is_none() {
                api.prevent_exit();
            }
        }
    });
}
