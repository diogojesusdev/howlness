use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, State, WindowEvent};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EngineInfo {
    port: u16,
    token: String,
    data_dir: String,
    version: String,
    node: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct NodeStatus {
    found: bool,
    path: Option<String>,
    version: Option<String>,
    requirement: String,
    error: Option<String>,
}

#[derive(Default)]
struct Supervisor {
    child: Mutex<Option<Child>>,
    info: Mutex<Option<EngineInfo>>,
    node: Mutex<Option<NodeStatus>>,
    counts: Mutex<(usize, usize)>,
    restarting: AtomicBool,
}

const KEYRING_SERVICE: &str = "howlness";
const KEYRING_USER: &str = "openrouter";
const NODE_REQUIREMENT: &str = "22.19.0";

/// Metadata from the `HOWLNESS_READY {...}` line the engine prints once it listens.
#[derive(Deserialize)]
struct ReadyLine {
    port: u16,
    token: String,
    #[serde(rename = "dataDir")]
    data_dir: String,
    version: String,
    node: String,
}

fn parse_version(text: &str) -> Option<(u32, u32, u32)> {
    let cleaned = text.trim().trim_start_matches('v');
    let mut parts = cleaned.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next()?.parse().ok()?;
    let patch = parts.next()?.chars().take_while(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap_or(0);
    Some((major, minor, patch))
}

fn node_candidates() -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(custom) = std::env::var("HOWLNESS_NODE") {
        if !custom.trim().is_empty() {
            candidates.push(PathBuf::from(custom));
        }
    }
    if let Ok(program_files) = std::env::var("ProgramFiles") {
        candidates.push(Path::new(&program_files).join("nodejs").join("node.exe"));
    }
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        candidates.push(Path::new(&local_app_data).join("Programs").join("nodejs").join("node.exe"));
        candidates.push(Path::new(&local_app_data).join("fnm").join("aliases").join("default").join("node.exe"));
    }
    if let Ok(home) = std::env::var("USERPROFILE") {
        candidates.push(Path::new(&home).join("scoop").join("apps").join("nodejs").join("current").join("node.exe"));
        candidates.push(Path::new(&home).join(".volta").join("bin").join("node.exe"));
    }
    candidates
}

fn resolve_node() -> NodeStatus {
    let minimum = parse_version(NODE_REQUIREMENT).unwrap_or((22, 19, 0));
    let mut errors: Vec<String> = Vec::new();
    let mut status: Option<NodeStatus> = None;

    let try_path = |path: &Path, status: &mut Option<NodeStatus>, errors: &mut Vec<String>| {
        if status.is_some() {
            return;
        }
        let output = Command::new(path).arg("--version").output();
        match output {
            Ok(output) if output.status.success() => {
                let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
                match parse_version(&version) {
                    Some(parsed) if parsed >= minimum => {
                        *status = Some(NodeStatus {
                            found: true,
                            path: Some(path.to_string_lossy().to_string()),
                            version: Some(version),
                            requirement: NODE_REQUIREMENT.to_string(),
                            error: None,
                        });
                    }
                    Some(_) => errors.push(format!("{} is older than {NODE_REQUIREMENT}", path.display())),
                    None => errors.push(format!("could not read the version of {}", path.display())),
                }
            }
            _ => errors.push(format!("{} is not a working node.exe", path.display())),
        }
    };

    for path in node_candidates() {
        if path.exists() {
            try_path(&path, &mut status, &mut errors);
        }
    }
    if status.is_none() {
        // Last resort: whatever `node` the machine resolves (GUI apps often miss the shell PATH).
        try_path(Path::new("node"), &mut status, &mut errors);
    }
    status.unwrap_or_else(|| NodeStatus {
        found: false,
        path: None,
        version: None,
        requirement: NODE_REQUIREMENT.to_string(),
        error: Some(errors.join("; ")),
    })
}

fn project_root() -> PathBuf {
    // apps/desktop/src-tauri -> repo root
    let mut path = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    for _ in 0..3 {
        path = path.parent().map(|parent| parent.to_path_buf()).unwrap_or(path);
    }
    path
}

fn engine_command(app: &tauri::AppHandle, node: &str) -> Result<Command, String> {
    let data_dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    std::fs::create_dir_all(&data_dir).map_err(|error| error.to_string())?;

    let mut command = Command::new(node);
    command
        .env("HOWLNESS_PORT", "0")
        .env("HOWLNESS_DATA_DIR", &data_dir)
        .env("HOWLNESS_HOST", "127.0.0.1")
        // This shell owns the engine process: a self-update asks the UI to call
        // restart_engine instead of exiting on its own.
        .env("HOWLNESS_SUPERVISED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if let Some(key) = read_key() {
        command.env("OPENROUTER_API_KEY", key);
    }

    if cfg!(debug_assertions) {
        let root = project_root();
        command
            .arg(root.join("node_modules").join("tsx").join("dist").join("cli.mjs"))
            .arg(root.join("apps").join("engine").join("src").join("main.ts"))
            .current_dir(&root);
    } else {
        let resource_dir = app.path().resource_dir().map_err(|error| error.to_string())?;
        let engine_dir = resource_dir.join("resources").join("engine");
        command.arg(engine_dir.join("main.mjs")).current_dir(&engine_dir);
    }

    Ok(command)
}

fn read_key() -> Option<String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).ok()?;
    entry.get_password().ok().filter(|value| !value.trim().is_empty())
}

/// Kills an engine and everything it spawned (tsx starts a child node).
fn kill_tree(child: &mut Child) {
    let pid = child.id();
    if cfg!(windows) {
        let _ = Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn wait_for_ready(child: &mut Child) -> Result<EngineInfo, String> {
    let stdout = child.stdout.take().ok_or("the engine has no stdout")?;
    let stderr = child.stderr.take();
    let reader = BufReader::new(stdout);
    let mut ready: Option<EngineInfo> = None;

    if let Some(stderr) = stderr {
        std::thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                eprintln!("[engine] {line}");
            }
        });
    }

    let deadline = Instant::now() + Duration::from_secs(45);
    let mut lines = reader.lines();
    while Instant::now() < deadline {
        match lines.next() {
            Some(Ok(line)) => {
                if let Some(rest) = line.strip_prefix("HOWLNESS_READY ") {
                    let parsed: ReadyLine = serde_json::from_str(rest).map_err(|error| format!("bad READY line: {error}"))?;
                    ready = Some(EngineInfo {
                        port: parsed.port,
                        token: parsed.token,
                        data_dir: parsed.data_dir,
                        version: parsed.version,
                        node: parsed.node,
                    });
                    break;
                }
                eprintln!("[engine] {line}");
            }
            Some(Err(error)) => return Err(format!("reading engine output failed: {error}")),
            None => break,
        }
    }

    // Keep draining stdout so the engine never blocks on a full pipe.
    std::thread::spawn(move || {
        for line in lines.map_while(Result::ok) {
            eprintln!("[engine] {line}");
        }
    });

    ready.ok_or_else(|| "the engine did not become ready in time".to_string())
}

/// Starts a fresh engine, replacing whatever the supervisor held. Safe to call from the tray.
fn boot_engine(app: &tauri::AppHandle, supervisor: &Arc<Supervisor>) -> Result<EngineInfo, String> {
    if let Ok(mut slot) = supervisor.child.lock() {
        if let Some(mut child) = slot.take() {
            kill_tree(&mut child);
        }
    }
    if let Ok(mut slot) = supervisor.info.lock() {
        *slot = None;
    }

    let node = resolve_node();
    if !node.found {
        return Err(format!(
            "Node.js {NODE_REQUIREMENT} or newer is required. {}",
            node.error.unwrap_or_default()
        ));
    }
    if let Ok(mut stored) = supervisor.node.lock() {
        *stored = Some(node.clone());
    }
    let node_path = node.path.clone().ok_or("node not found")?;
    let mut command = engine_command(app, &node_path)?;
    let mut child = command.spawn().map_err(|error| format!("could not start the engine: {error}"))?;
    let info = wait_for_ready(&mut child)?;
    if let Ok(mut slot) = supervisor.info.lock() {
        *slot = Some(info.clone());
    }
    if let Ok(mut slot) = supervisor.child.lock() {
        *slot = Some(child);
    }
    let _ = app.emit("engine-ready", &info);
    Ok(info)
}

fn start_in_background(app: tauri::AppHandle, supervisor: Arc<Supervisor>) {
    std::thread::spawn(move || {
        supervisor.restarting.store(true, Ordering::SeqCst);
        if let Err(error) = boot_engine(&app, &supervisor) {
            eprintln!("[howlness] {error}");
            let _ = app.emit("engine-failed", error);
        }
        supervisor.restarting.store(false, Ordering::SeqCst);
    });
}

#[tauri::command]
fn engine_info(supervisor: State<'_, Arc<Supervisor>>) -> Result<EngineInfo, String> {
    for _ in 0..300 {
        if let Some(info) = supervisor.info.lock().map_err(|error| error.to_string())?.clone() {
            return Ok(info);
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err("the engine is not ready".to_string())
}

#[tauri::command]
fn node_status(supervisor: State<'_, Arc<Supervisor>>) -> NodeStatus {
    supervisor.node.lock().map(|value| value.clone()).ok().flatten().unwrap_or_else(resolve_node)
}

/// Restart the engine only (the tray uses the same path). The UI reloads on `engine-ready`.
#[tauri::command]
fn restart_engine(app: tauri::AppHandle, supervisor: State<'_, Arc<Supervisor>>) -> Result<(), String> {
    supervisor.restarting.store(true, Ordering::SeqCst);
    let result = boot_engine(&app, &supervisor);
    supervisor.restarting.store(false, Ordering::SeqCst);
    result.map(|_| ())
}

#[tauri::command]
fn set_counts(app: tauri::AppHandle, supervisor: State<'_, Arc<Supervisor>>, waiting: usize, running: usize) {
    if let Ok(mut counts) = supervisor.counts.lock() {
        *counts = (waiting, running);
    }
    if let Some(tray) = app.tray_by_id("main") {
        let label = match (waiting, running) {
            (0, 0) => "howlness".to_string(),
            (w, 0) => format!("howlness — {w} waiting"),
            (0, r) => format!("howlness — {r} running"),
            (w, r) => format!("howlness — {w} waiting, {r} running"),
        };
        let _ = tray.set_tooltip(Some(&label));
    }
}

#[tauri::command]
fn set_api_key(key: String) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|error| error.to_string())?;
    if key.trim().is_empty() {
        entry.delete_credential().map_err(|error| error.to_string())?;
    } else {
        entry.set_password(key.trim()).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn has_api_key() -> bool {
    read_key().is_some()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let supervisor = Arc::new(Supervisor::default());
    let state_for_setup = supervisor.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .manage(supervisor.clone())
        .on_window_event(|window, event| {
            // Closing the window keeps the harness alive in the tray.
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .setup(move |app| {
            let handle = app.handle().clone();

            let show_item = MenuItem::with_id(&handle, "show", "Show howlness", true, None::<&str>)?;
            let restart_item = MenuItem::with_id(&handle, "restart", "Restart harness", true, None::<&str>)?;
            let data_item = MenuItem::with_id(&handle, "data", "Open data folder", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(&handle, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(&handle, &[&show_item, &restart_item, &data_item, &quit_item])?;
            let tray_menu = menu.clone();
            let menu_supervisor = supervisor.clone();

            let mut tray = TrayIconBuilder::with_id("main")
                .tooltip("howlness")
                // The menu belongs to the right click. Without this, a left click
                // would open the menu too, while the handler below opens the window.
                .show_menu_on_left_click(false)
                .menu(&tray_menu);
            // Without an image Windows draws an empty slot in the notification area.
            if let Some(icon) = handle.default_window_icon().cloned() {
                tray = tray.icon(icon);
            }
            tray
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "restart" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                        start_in_background(app.clone(), menu_supervisor.clone());
                    }
                    "data" => {
                        if let Ok(dir) = app.path().app_data_dir() {
                            let _ = std::fs::create_dir_all(&dir);
                            let _ = Command::new("explorer").arg(&dir).spawn();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    // Only a left-button release opens the window. This used to match
                    // every Click, so a right click focused the window before the tray
                    // menu (Show / Restart / data folder / Quit) could be used.
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        if let Some(window) = tray.app_handle().get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                })
                .build(&handle)?;

            start_in_background(handle.clone(), state_for_setup.clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            engine_info,
            node_status,
            restart_engine,
            set_counts,
            set_api_key,
            has_api_key
        ])
        .build(tauri::generate_context!())
        .expect("error while building howlness")
        .run(|app, event| {
            if let tauri::RunEvent::ExitRequested { .. } = event {
                if let Some(supervisor) = app.try_state::<Arc<Supervisor>>() {
                    if let Ok(mut child) = supervisor.child.lock() {
                        if let Some(mut child) = child.take() {
                            kill_tree(&mut child);
                        }
                    }
                }
            }
        });
}
