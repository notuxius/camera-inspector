
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod data;
#[cfg(target_os = "macos")]
#[path = "mac_usb.rs"]
mod usb;
#[cfg(target_os = "windows")]
#[path = "win_usb.rs"]
mod usb;

use camera_inspector::{camera::{Device, Reading}, feedback, photo, wifi};
use serde::{Deserialize, Serialize};
use std::{
    env, fs, io,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU32, Ordering}},
};
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, Theme, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

const FIT_HEIGHT_ON_LOAD: u32 = u32::MAX;
const PLATFORM: &str = if cfg!(target_os = "macos") { "macOS" } else { "Windows" };

#[derive(Clone)]
struct Inspector {
    settings_dir: PathBuf,
    history_dir: PathBuf,
    devices: Arc<Mutex<Vec<Device>>>,
    operation: Arc<Mutex<()>>,
    cancelled: Arc<AtomicBool>,
    smoke: bool,
    center_on_startup: bool,
    fitted_height: Arc<AtomicU32>,
}

#[derive(Serialize)]
struct Report {
    reading: Reading,
    comparison: Option<data::Comparison>,
}

impl Inspector {
    fn report(&self, reading: Reading) -> Report {
        let comparison = data::history(&self.history_dir, &reading);
        Report { reading, comparison }
    }
}

#[derive(Serialize)]
struct Settings {
    language: String,
    theme: String,
    version: &'static str,
    platform: &'static str,
    smoke: bool,
}

fn error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CameraFailure {
    disconnected: bool,
    cancelled: bool,
    code: feedback::FailureCode,
}

impl From<io::Error> for CameraFailure {
    fn from(error: io::Error) -> Self {
        eprintln!("{error}");
        let kind = error.kind();
        Self {
            disconnected: kind == io::ErrorKind::NotConnected,
            cancelled: kind == io::ErrorKind::Interrupted,
            code: kind.into(),
        }
    }
}

async fn background<T: Send + 'static>(
    state: State<'_, Inspector>, work: impl FnOnce(&Inspector) -> io::Result<T> + Send + 'static,
) -> Result<T, CameraFailure> {
    let state = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _active = state.operation.try_lock().map_err(|_| io::Error::other("A camera operation is already running."))?;
        work(&state)
    }).await.map_err(|error| CameraFailure::from(io::Error::other(error.to_string())))?
        .map_err(Into::into)
}

#[tauri::command]
async fn scan_usb(state: State<'_, Inspector>) -> Result<Vec<Device>, CameraFailure> {
    background(state, |state| {
        let devices = usb::find()?;
        *state.devices.lock().map_err(|_| io::Error::other("Camera list is unavailable."))? = devices.clone();
        Ok(devices)
    }).await
}

#[tauri::command]
async fn read_usb(state: State<'_, Inspector>, id: String) -> Result<Report, CameraFailure> {
    background(state, move |state| {
        let device = state.devices.lock().map_err(|_| io::Error::other("Camera list is unavailable."))?
            .iter().find(|device| device.id == id).cloned()
            .ok_or_else(|| io::Error::new(io::ErrorKind::NotConnected, "Camera is unavailable."))?;
        let result = usb::read(device);
        if result.as_ref().is_err_and(|error| error.kind() == io::ErrorKind::NotConnected) {
            if let Ok(mut devices) = state.devices.lock() {
                devices.retain(|device| device.id != id);
            }
        }
        Ok(state.report(result?))
    }).await
}

#[tauri::command]
async fn scan_wifi(state: State<'_, Inspector>) -> Result<Vec<wifi::DiscoveredCamera>, CameraFailure> {
    background(state, |state| {
        state.cancelled.store(false, Ordering::Relaxed);
        wifi::discover(&state.cancelled)
    }).await
}

#[tauri::command]
async fn read_wifi(state: State<'_, Inspector>, address: String) -> Result<Report, CameraFailure> {
    background(state, move |state| {
        state.cancelled.store(false, Ordering::Relaxed);
        let address = wifi::parse_address(&address).ok_or_else(|| io::Error::other("Invalid camera address."))?;
        let id = data::client_id(&state.settings_dir)?;
        let reading = wifi::read(SocketAddr::from((address, wifi::PORT)), id, &state.cancelled)?;
        Ok(state.report(reading))
    }).await
}

#[tauri::command]
fn cancel_wifi(state: State<'_, Inspector>) {
    state.cancelled.store(true, Ordering::Relaxed);
}

#[tauri::command]
async fn open_photo(window: WebviewWindow, state: State<'_, Inspector>) -> Result<Option<Report>, CameraFailure> {
    background(state, move |_| {
        let file = window.dialog().file()
            .set_parent(&window)
            .add_filter("Original camera photo", &["nef", "arw", "raf", "pef", "dng", "jpg", "jpeg"])
            .blocking_pick_file();
        file.map(|file| {
            let path = file.into_path().map_err(io::Error::other)?;
            Ok(Report { reading: photo::read(&path)?, comparison: None })
        }).transpose()
    }).await
}

fn messages(language: &str) -> Option<&'static str> {
    Some(match language {
        "en" => include_str!("../../Locales/en.json"),
        "ar" => include_str!("../../Locales/ar.json"),
        "arz" => include_str!("../../Locales/arz.json"),
        "bn" => include_str!("../../Locales/bn.json"),
        "zh" => include_str!("../../Locales/zh.json"),
        "fr" => include_str!("../../Locales/fr.json"),
        "de" => include_str!("../../Locales/de.json"),
        "hi" => include_str!("../../Locales/hi.json"),
        "id" => include_str!("../../Locales/id.json"),
        "ja" => include_str!("../../Locales/ja.json"),
        "pcm" => include_str!("../../Locales/pcm.json"),
        "pt" => include_str!("../../Locales/pt.json"),
        "ru" => include_str!("../../Locales/ru.json"),
        "es" => include_str!("../../Locales/es.json"),
        "uk" => include_str!("../../Locales/uk.json"),
        "ur" => include_str!("../../Locales/ur.json"),
        _ => return None,
    })
}

#[tauri::command]
fn catalog(language: &str) -> Result<&'static str, &'static str> {
    messages(language).ok_or("Unknown language.")
}

#[tauri::command]
fn settings(state: State<'_, Inspector>) -> Settings {
    let language = data::text(&state.settings_dir.join("language.txt"));
    let theme = data::text(&state.settings_dir.join("theme.txt"));
    Settings {
        language: if messages(&language).is_some() { language } else { "system".into() },
        theme: if !theme.is_empty() && native_theme(&theme).is_ok() { theme } else { "System".into() },
        version: env!("CARGO_PKG_VERSION"),
        platform: PLATFORM,
        smoke: state.smoke,
    }
}

#[tauri::command]
async fn send_feedback(report: feedback::Feedback) -> Result<(), feedback::SendError> {
    tauri::async_runtime::spawn_blocking(move || report.send(PLATFORM))
        .await.map_err(|_| feedback::SendError::Unconfirmed)?
}

#[tauri::command]
fn save_language(state: State<'_, Inspector>, language: &str) -> Result<(), String> {
    if language != "system" && messages(language).is_none() {
        return Err("Unknown language.".into());
    }
    data::replace(&state.settings_dir.join("language.txt"), language.as_bytes()).map_err(error)
}

#[tauri::command]
fn save_theme(state: State<'_, Inspector>, window: WebviewWindow, theme: &str) -> Result<(), String> {
    apply_theme(&window, theme)?;
    data::replace(&state.settings_dir.join("theme.txt"), theme.as_bytes()).map_err(error)
}

fn apply_theme(window: &WebviewWindow, theme: &str) -> Result<(), String> {
    window.set_theme(native_theme(theme)?).map_err(error)
}

fn native_theme(theme: &str) -> Result<Option<Theme>, String> {
    match theme {
        "Light" | "Paper" | "Sage" => Ok(Some(Theme::Light)),
        "Dark" | "Graphite" | "Darkroom" => Ok(Some(Theme::Dark)),
        "System" | "" => Ok(None),
        _ => Err("Unknown theme.".into()),
    }
}

#[cfg(target_os = "windows")]
fn startup_background(theme: &str) -> tauri::webview::Color {
    use tauri::webview::Color;
    use windows::{
        Win32::{
            Foundation::ERROR_SUCCESS,
            System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW},
        },
        core::w,
    };

    // Match the dashboard backgrounds in ui/style.css while WebView2 starts.
    match theme {
        "Dark" => Color(20, 27, 33, 255),
        "Graphite" => Color(22, 23, 25, 255),
        "Darkroom" => Color(28, 21, 21, 255),
        "Light" => Color(242, 247, 251, 255),
        "Paper" => Color(244, 238, 227, 255),
        "Sage" => Color(232, 241, 232, 255),
        _ => {
            let mut light = 1u32;
            let mut size = size_of_val(&light) as u32;
            let status = unsafe {
                RegGetValueW(
                    HKEY_CURRENT_USER,
                    w!(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"),
                    w!("AppsUseLightTheme"),
                    RRF_RT_REG_DWORD,
                    None,
                    Some((&mut light as *mut u32).cast()),
                    Some(&mut size),
                )
            };
            if status == ERROR_SUCCESS && light == 0 {
                Color(22, 23, 25, 255)
            } else {
                Color(242, 247, 251, 255)
            }
        }
    }
}

#[tauri::command]
fn open_link(url: &str) -> Result<(), String> {
    let parsed = tauri::Url::parse(url).map_err(error)?;
    if parsed.scheme() != "https" || parsed.host().is_none() {
        return Err("Expected an HTTPS link.".into());
    }
    tauri_plugin_opener::open_url(parsed.as_str(), None::<&str>).map_err(error)
}

#[tauri::command]
fn fit_window(window: WebviewWindow, min_width: u32) -> Result<(), String> {
    let min_width = f64::from(min_width.clamp(540, 1200));
    window.set_min_size(Some(LogicalSize::new(min_width, 560.0))).map_err(error)?;
    if !window.is_maximized().map_err(error)? {
        let size = window.inner_size().map_err(error)?.to_logical::<f64>(window.scale_factor().map_err(error)?);
        if size.width < min_width {
            window.set_size(LogicalSize::new(min_width, size.height)).map_err(error)?;
        }
    }
    Ok(())
}

#[tauri::command]
fn fit_height(window: WebviewWindow, state: State<'_, Inspector>, content_height: u32) -> Result<(), String> {
    let fitted = state.fitted_height.load(Ordering::Relaxed);
    if fitted == 0 || window.is_minimized().map_err(error)? || window.is_fullscreen().map_err(error)?
        || (window.is_visible().map_err(error)? && window.is_maximized().map_err(error)?)
    {
        return Ok(());
    }
    let size = window.inner_size().map_err(error)?;
    if fitted != FIT_HEIGHT_ON_LOAD && size.height.abs_diff(fitted) > 2 {
        state.fitted_height.store(0, Ordering::Relaxed);
        return Ok(());
    }
    let scale = window.scale_factor().map_err(error)?;
    let min_height = (560.0 * scale).ceil() as u32;
    let outer_height = window.outer_size().map_err(error)?.height;
    let frame_height = outer_height.saturating_sub(size.height);
    let max_height = window.current_monitor().map_err(error)?.map_or(u32::MAX, |monitor| {
        monitor.work_area().size.height.saturating_sub(frame_height).max(min_height)
    });
    let height = (f64::from(content_height) * scale).ceil() as u32;
    let height = height.clamp(min_height, max_height);
    if size.height != height {
        window.set_size(PhysicalSize::new(size.width, height)).map_err(error)?;
    }
    state.fitted_height.store(height, Ordering::Relaxed);
    Ok(())
}

fn center_startup_window(window: &WebviewWindow) -> tauri::Result<Option<PhysicalPosition<i32>>> {
    let monitor = match window.primary_monitor()? {
        Some(monitor) => monitor,
        None => match window.current_monitor()? {
            Some(monitor) => monitor,
            None => return Ok(None),
        },
    };
    let area = monitor.work_area();
    let size = window.outer_size()?;
    let position = PhysicalPosition::new(
        area.position.x + (area.size.width.saturating_sub(size.width) / 2) as i32,
        area.position.y + (area.size.height.saturating_sub(size.height) / 2) as i32,
    );
    window.set_position(position)?;
    Ok(Some(position))
}

#[tauri::command]
fn ui_ready(app: AppHandle, window: WebviewWindow, state: State<'_, Inspector>, smoke_error: Option<String>) -> Result<(), String> {
    // The dashboard can change the window size before it is shown.
    let center = if state.center_on_startup {
        center_startup_window(&window).map_err(error)?
    } else {
        None
    };
    if state.smoke {
        if let Some(error) = smoke_error {
            eprintln!("{error}");
            app.exit(1);
            return Ok(());
        }
        let actual = window.outer_position().map_err(error)?;
        let centered = center.is_some_and(|position|
            actual.x.abs_diff(position.x) <= 2 && actual.y.abs_diff(position.y) <= 2);
        if !centered {
            eprintln!("Expected startup position {center:?}, got {actual:?}");
        }
        let fitted = state.fitted_height.load(Ordering::Relaxed);
        let height = window.inner_size().map_err(error)?.height;
        if height.abs_diff(fitted) > 2 {
            eprintln!("Expected fitted dashboard height {fitted}, got {height}");
        }
        app.exit(if centered && height.abs_diff(fitted) <= 2 { 0 } else { 1 });
        return Ok(());
    }
    window.show().map_err(error)
}

#[derive(Copy, Clone, Deserialize, Serialize)]
#[serde(rename_all = "PascalCase")]
struct Placement {
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    maximized: bool,
    #[serde(default)]
    fit_height: bool,
}

fn read_placement(window: &WebviewWindow) -> Option<Placement> {
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    Some(Placement {
        left: position.x, top: position.y,
        right: position.x.checked_add(i32::try_from(size.width).ok()?)?,
        bottom: position.y.checked_add(i32::try_from(size.height).ok()?)?,
        maximized: false,
        fit_height: false,
    })
}

fn restore_window(window: &WebviewWindow, path: &Path, fitted_height: Arc<AtomicU32>) -> bool {
    let saved = fs::read(path).ok().and_then(|value| serde_json::from_slice::<Placement>(&value).ok());
    let mut position_restored = false;
    let mut maximize = false;
    if let Some(saved) = saved {
        let size = saved.right.checked_sub(saved.left).zip(saved.bottom.checked_sub(saved.top))
            .filter(|(width, height)| (360..=16_384).contains(width) && (280..=16_384).contains(height));
        if let Some((width, height)) = size {
            maximize = saved.maximized;
            if !saved.fit_height {
                fitted_height.store(0, Ordering::Relaxed);
            }
            let _ = window.set_size(PhysicalSize::new(width as u32, height as u32));
            let point = (f64::from(saved.left) + 48.0, f64::from(saved.top) + 24.0);
            if window.monitor_from_point(point.0, point.1).ok().flatten().is_some() {
                position_restored = window.set_position(PhysicalPosition::new(saved.left, saved.top)).is_ok();
            }
            if maximize && !position_restored {
                let _ = center_startup_window(window);
            }
        }
    }

    let window = window.clone();
    let path = path.to_owned();
    let placement = Mutex::new(read_placement(&window));
    let observer = window.clone();
    window.on_window_event(move |event| {
        let Ok(mut value) = placement.lock() else { return };
        let maximized = observer.is_maximized().unwrap_or(false);
        match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) if !maximized && !observer.is_minimized().unwrap_or(false) => {
                *value = read_placement(&observer);
            }
            WindowEvent::CloseRequested { .. } => {
                if let Some(saved) = value.as_mut() {
                    saved.maximized = maximized;
                    let fitted = fitted_height.load(Ordering::Relaxed);
                    let height = saved.bottom.saturating_sub(saved.top) as u32;
                    saved.fit_height = height.abs_diff(fitted) <= 2 || fitted == FIT_HEIGHT_ON_LOAD;
                    if let Ok(content) = serde_json::to_vec(&saved) {
                        let _ = data::replace(&path, &content);
                    }
                }
            }
            _ => {}
        }
    });
    if maximize {
        let _ = window.maximize();
    }
    position_restored || maximize
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                if window.is_minimized().unwrap_or(false) {
                    let _ = window.unminimize();
                }
                if window.is_visible().unwrap_or(false) {
                    let _ = window.set_focus();
                }
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let smoke = env::args().any(|arg| arg == "--smoke-test");
            let history_dir = if cfg!(target_os = "windows") {
                app.path().local_data_dir()?.join("Camera Info")
            } else {
                app.path().data_dir()?.join("Camera Inspector")
            };
            let settings_dir = if cfg!(target_os = "windows") {
                // The Windows uninstaller clears the bundle data directory on request.
                let settings = app.path().app_local_data_dir()?;
                if !smoke && let Err(error) = data::move_legacy_settings(&history_dir, &settings) {
                    eprintln!("Could not move legacy settings: {error}");
                }
                settings
            } else {
                history_dir.clone()
            };
            let theme = data::text(&settings_dir.join("theme.txt"));
            let config = app.config().app.windows.iter().find(|config| config.label == "main")
                .ok_or_else(|| io::Error::other("Missing dashboard window configuration."))?;
            let builder = WebviewWindowBuilder::from_config(app, config)?;
            #[cfg(target_os = "windows")]
            let builder = builder.background_color(startup_background(&theme));
            let window = builder.build()?;
            let fitted_height = Arc::new(AtomicU32::new(FIT_HEIGHT_ON_LOAD));
            let center_on_startup = smoke || !restore_window(&window, &settings_dir.join("window.json"), fitted_height.clone());
            let _ = apply_theme(&window, &theme);
            app.manage(Inspector {
                settings_dir, history_dir, devices: Arc::default(), operation: Arc::default(),
                cancelled: Arc::default(), smoke, center_on_startup, fitted_height,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scan_usb, read_usb, scan_wifi, read_wifi, cancel_wifi, open_photo, catalog, settings,
            save_language, save_theme, open_link, fit_window, fit_height, ui_ready, send_feedback,
        ])
        .run(tauri::generate_context!())
        .expect("Camera Inspector could not start.");
}
