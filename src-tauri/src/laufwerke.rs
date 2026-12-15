//! USB-Sticks finden (KAN-68): Wechseldatenträger und USB-Platten mit eingelegtem Datenträger,
//! über die Windows-Schnittstelle direkt (kein Tauri-Plugin, keine Zusatz-Bibliothek).

use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Laufwerk {
    /// Laufwerksbuchstabe mit Doppelpunkt, z. B. `E:`
    pub buchstabe: String,
    /// Name des Datenträgers, z. B. `USB-STICK`; leer, wenn keiner vergeben ist
    pub name: String,
}

impl Laufwerk {
    /// Wurzel des Laufwerks, z. B. `E:\`
    pub fn wurzel(&self) -> std::path::PathBuf {
        std::path::PathBuf::from(format!("{}\\", self.buchstabe))
    }
}

#[cfg(windows)]
mod win {
    use std::ffi::c_void;

    #[link(name = "kernel32")]
    unsafe extern "system" {
        pub fn GetLogicalDrives() -> u32;
        pub fn GetDriveTypeW(wurzel: *const u16) -> u32;
        pub fn GetVolumeInformationW(
            wurzel: *const u16,
            name: *mut u16,
            name_laenge: u32,
            seriennummer: *mut u32,
            max_laenge: *mut u32,
            merkmale: *mut u32,
            dateisystem: *mut u16,
            dateisystem_laenge: u32,
        ) -> i32;
        pub fn GetThreadErrorMode() -> u32;
        pub fn SetThreadErrorMode(neu: u32, alt: *mut u32) -> i32;
        pub fn CreateFileW(
            name: *const u16,
            zugriff: u32,
            teilen: u32,
            sicherheit: *mut c_void,
            anlegen: u32,
            merkmale: u32,
            vorlage: *mut c_void,
        ) -> *mut c_void;
        pub fn DeviceIoControl(
            geraet: *mut c_void,
            code: u32,
            ein: *const c_void,
            ein_laenge: u32,
            aus: *mut c_void,
            aus_laenge: u32,
            geliefert: *mut u32,
            overlapped: *mut c_void,
        ) -> i32;
        pub fn CloseHandle(h: *mut c_void) -> i32;
    }
    pub const DRIVE_REMOVABLE: u32 = 2;
    pub const DRIVE_FIXED: u32 = 3;
    /// Kein Windows-Fenster „Kein Datenträger im Laufwerk“ bei leeren Kartenlesern oder abgezogenem Stick
    pub const SEM_FAILCRITICALERRORS: u32 = 0x0001;
    pub const FILE_SHARE_READ_WRITE: u32 = 0x1 | 0x2;
    pub const OPEN_EXISTING: u32 = 3;
    pub const IOCTL_STORAGE_QUERY_PROPERTY: u32 = 0x002D_1400;
    /// `STORAGE_BUS_TYPE::BusTypeUsb`
    pub const BUS_USB: u32 = 7;

    /// `STORAGE_PROPERTY_QUERY` mit `StorageDeviceProperty` und `PropertyStandardQuery`
    #[repr(C)]
    pub struct Anfrage {
        pub eigenschaft: u32,
        pub art: u32,
        pub zusatz: [u8; 4],
    }

    /// Anfang von `STORAGE_DEVICE_DESCRIPTOR` bis einschließlich `BusType`
    #[repr(C)]
    #[derive(Default)]
    pub struct Beschreibung {
        pub version: u32,
        pub groesse: u32,
        pub geraetetyp: u8,
        pub geraetetyp_zusatz: u8,
        pub wechselmedium: u8,
        pub warteschlange: u8,
        pub hersteller: u32,
        pub produkt: u32,
        pub revision: u32,
        pub seriennummer: u32,
        pub bus: u32,
        pub rohlaenge: u32,
    }
}

/// Unterdrückt für die Dauer des Werts Windows-Fehlerfenster wie „Kein Datenträger im Laufwerk“
/// in diesem Thread und stellt danach den vorigen Zustand her.
pub struct OhneFehlerfenster {
    #[cfg(windows)]
    vorher: u32,
}

impl OhneFehlerfenster {
    pub fn an() -> Self {
        #[cfg(windows)]
        // SAFETY: Ändert nur den Fehlermodus des eigenen Threads; der vorige Wert wird in `drop` zurückgesetzt.
        unsafe {
            let vorher = win::GetThreadErrorMode();
            win::SetThreadErrorMode(vorher | win::SEM_FAILCRITICALERRORS, std::ptr::null_mut());
            Self { vorher }
        }
        #[cfg(not(windows))]
        Self {}
    }
}

impl Drop for OhneFehlerfenster {
    fn drop(&mut self) {
        #[cfg(windows)]
        // SAFETY: siehe `an`
        unsafe {
            win::SetThreadErrorMode(self.vorher, std::ptr::null_mut());
        }
    }
}

/// Buchstaben der Laufwerke aus der Bitmaske von `GetLogicalDrives` (Bit 0 = A).
fn buchstaben(maske: u32) -> Vec<char> {
    (0..26u8).filter(|i| maske & (1 << i) != 0).map(|i| char::from(b'A' + i)).collect()
}

/// Hängt das Laufwerk am USB? Viele schnelle Sticks und alle USB-Platten melden sich als feste
/// Platte statt als Wechseldatenträger; die erkennt man nur am Anschluss.
#[cfg(windows)]
fn haengt_am_usb(b: char) -> bool {
    use std::ffi::c_void;
    use std::ptr::null_mut;
    let geraet: Vec<u16> = format!("\\\\.\\{b}:").encode_utf16().chain(Some(0)).collect();
    // SAFETY: Zugriff 0 öffnet das Gerät nur zum Abfragen, ohne Lese- oder Schreibrecht. Ein- und
    // Ausgabepuffer sind eigene `repr(C)`-Werte mit passender Größe; der Griff wird immer geschlossen.
    unsafe {
        let h = win::CreateFileW(geraet.as_ptr(), 0, win::FILE_SHARE_READ_WRITE, null_mut(), win::OPEN_EXISTING, 0, null_mut());
        if h.is_null() || h as isize == -1 {
            return false;
        }
        let anfrage = win::Anfrage { eigenschaft: 0, art: 0, zusatz: [0; 4] };
        let mut aus = win::Beschreibung::default();
        let mut geliefert = 0u32;
        let ok = win::DeviceIoControl(
            h,
            win::IOCTL_STORAGE_QUERY_PROPERTY,
            &anfrage as *const _ as *const c_void,
            size_of::<win::Anfrage>() as u32,
            &mut aus as *mut _ as *mut c_void,
            size_of::<win::Beschreibung>() as u32,
            &mut geliefert,
            null_mut(),
        );
        win::CloseHandle(h);
        // `bus` steht bei Byte 28; nur gültig, wenn Windows so weit geliefert hat
        ok != 0 && geliefert >= 32 && aus.bus == win::BUS_USB
    }
}

/// Alle eingesteckten USB-Sticks und USB-Platten. Ein Laufwerk ohne Datenträger (leerer Kartenleser)
/// fehlt in der Liste, ebenso eingebaute Platten.
#[cfg(windows)]
pub fn wechseldatentraeger() -> Vec<Laufwerk> {
    use std::ptr::null_mut;
    let _still = OhneFehlerfenster::an();
    let mut liste = Vec::new();
    // SAFETY: Alle Zeiger zeigen auf eigene, nullterminierte Puffer mit passender Länge oder sind null,
    // wo Windows das erlaubt.
    unsafe {
        for b in buchstaben(win::GetLogicalDrives()) {
            let wurzel: Vec<u16> = format!("{b}:\\").encode_utf16().chain(Some(0)).collect();
            match win::GetDriveTypeW(wurzel.as_ptr()) {
                win::DRIVE_REMOVABLE => {}
                win::DRIVE_FIXED if haengt_am_usb(b) => {}
                _ => continue,
            }
            let mut name = [0u16; 261];
            let ok = win::GetVolumeInformationW(
                wurzel.as_ptr(),
                name.as_mut_ptr(),
                name.len() as u32,
                null_mut(),
                null_mut(),
                null_mut(),
                null_mut(),
                0,
            );
            if ok == 0 {
                continue;
            }
            let laenge = name.iter().position(|&c| c == 0).unwrap_or(name.len());
            liste.push(Laufwerk { buchstabe: format!("{b}:"), name: String::from_utf16_lossy(&name[..laenge]) });
        }
    }
    liste
}

#[cfg(not(windows))]
pub fn wechseldatentraeger() -> Vec<Laufwerk> {
    Vec::new()
}

/// Sucht den Stick mit diesem Buchstaben (`E:` oder `e`) unter den gerade eingesteckten.
pub fn finden(buchstabe: &str) -> Option<Laufwerk> {
    let gesucht = buchstabe.trim().trim_end_matches(['\\', '/']).trim_end_matches(':').to_ascii_uppercase();
    wechseldatentraeger().into_iter().find(|l| l.buchstabe.trim_end_matches(':') == gesucht)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn buchstaben_aus_der_bitmaske() {
        assert_eq!(buchstaben(0), Vec::<char>::new());
        assert_eq!(buchstaben(0b101), vec!['A', 'C']);
        assert_eq!(buchstaben(1 << 4 | 1 << 25), vec!['E', 'Z']);
        // Bits über Z hinaus gibt es nicht
        assert_eq!(buchstaben(u32::MAX).len(), 26);
    }

    #[test]
    fn auflisten_liefert_nur_laufwerksbuchstaben() {
        // Auf dem Entwicklerrechner steckt vielleicht ein Stick, vielleicht nicht: nur die Form prüfen
        for l in wechseldatentraeger() {
            assert_eq!(l.buchstabe.len(), 2, "{l:?}");
            assert!(l.buchstabe.ends_with(':'));
            assert!(finden(&l.buchstabe).is_some());
        }
        // Die Systemplatte hängt nicht am USB
        assert!(finden("C:").is_none());
        assert!(finden("..\\Windows").is_none());
    }

    #[cfg(windows)]
    #[test]
    fn systemplatte_haengt_nicht_am_usb() {
        assert!(!haengt_am_usb('C'));
        // Ein Laufwerk, das es nicht gibt, auch nicht
        let frei = buchstaben(!unsafe { win::GetLogicalDrives() } & 0x03FF_FFFF);
        if let Some(&b) = frei.last() {
            assert!(!haengt_am_usb(b));
        }
    }

    #[test]
    fn fehlerfenster_aus_stellt_den_vorigen_zustand_her() {
        #[cfg(windows)]
        {
            let vorher = unsafe { win::GetThreadErrorMode() };
            {
                let _still = OhneFehlerfenster::an();
                let jetzt = unsafe { win::GetThreadErrorMode() };
                assert_eq!(jetzt, vorher | win::SEM_FAILCRITICALERRORS);
            }
            assert_eq!(unsafe { win::GetThreadErrorMode() }, vorher);
        }
    }

    #[test]
    fn wurzel_des_laufwerks() {
        let l = Laufwerk { buchstabe: "E:".into(), name: "STICK".into() };
        assert_eq!(l.wurzel(), std::path::PathBuf::from("E:\\"));
    }
}
