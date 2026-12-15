mod befehle;
pub mod crypto;
pub mod ablage;
pub mod db;
pub mod fehlerbericht;
pub mod laufwerke;
pub mod protokoll;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let zustand = befehle::AppZustand::neu().expect("Daten-Ordner nicht ermittelbar");
    // Ein Absturz im Rust-Teil landet noch im Fehlerprotokoll, bevor das Programm endet (KAN-276)
    let ordner = zustand.daten_ordner.clone();
    let vorher = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        // Nur der Dateiname, ohne Pfade des Rechners, auf dem gebaut wurde
        let ort = info
            .location()
            .map(|o| format!(" ({})", o.file().rsplit(['/', '\\']).next().unwrap_or("")))
            .unwrap_or_default();
        let text = info
            .payload()
            .downcast_ref::<&str>()
            .map(|s| s.to_string())
            .or_else(|| info.payload().downcast_ref::<String>().cloned())
            .unwrap_or_else(|| "unbekannt".into());
        protokoll::schreiben_im_absturz(&ordner, &format!("{text}{ort}"));
        vorher(info);
    }));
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
            befehle::sicherungen_alle,
            befehle::sicherung_abfrage,
            befehle::wiederherstellen,
            befehle::usb_laufwerke,
            befehle::usb_sichern,
            befehle::sperren,
            befehle::fehler_melden,
            befehle::fehlerbericht_vorschau,
            befehle::fehlerbericht_speichern,
            befehle::export_ordner,
            befehle::export_speichern,
            befehle::export_zeigen,
        ])
        .run(tauri::generate_context!())
        .expect("Fehler beim Starten von Vermögensblick");
}
