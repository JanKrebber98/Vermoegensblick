mod befehle;
pub mod crypto;
pub mod db;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let zustand = befehle::AppZustand::neu().expect("Daten-Ordner nicht ermittelbar");
    tauri::Builder::default()
        // Muss als erstes Plugin stehen: ein zweiter Doppelklick holt das offene Fenster
        // nach vorn, statt eine zweite Instanz auf dieselbe Datenbank loszulassen.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(fenster) = app.get_webview_window("main") {
                let _ = fenster.unminimize();
                let _ = fenster.set_focus();
            }
        }))
        .manage(zustand)
        .invoke_handler(tauri::generate_handler![
            befehle::status,
            befehle::einrichten,
            befehle::entsperren,
            befehle::mit_code_entsperren,
            befehle::passwort_aendern,
            befehle::neuer_wiederherstellungscode,
            befehle::abfrage,
            befehle::ausfuehren,
            befehle::sichern,
            befehle::sicherungen,
            befehle::sperren,
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten von Vermögensblick");
}
