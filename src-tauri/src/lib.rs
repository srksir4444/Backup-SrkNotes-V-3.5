#[tauri::command]
fn get_opened_file() -> Option<String> {
    for arg in std::env::args().skip(1) {
        let trimmed = arg.trim().trim_matches('"');
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        let lower = trimmed.to_lowercase();
        if lower.ends_with(".srknotes")
            || lower.ends_with(".json")
            || std::path::Path::new(trimmed).is_file()
        {
            return Some(trimmed.to_string());
        }
    }
    None
}

#[tauri::command]
fn read_opened_file(path: String) -> Result<String, String> {
    let clean = path.trim().trim_matches('"');
    let content = std::fs::read_to_string(clean).map_err(|e| e.to_string())?;
    Ok(content.trim_start_matches('\u{feff}').to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![get_opened_file, read_opened_file])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
