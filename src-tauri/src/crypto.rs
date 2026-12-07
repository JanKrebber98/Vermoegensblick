//! Schlüsselverwaltung.
//!
//! Die Datenbank wird mit einem zufälligen 32-Byte-Schlüssel verschlüsselt. Dieser
//! Schlüssel liegt in `schluessel.json` zweimal verschlüsselt: einmal mit dem Passwort,
//! einmal mit dem Wiederherstellungscode (Argon2id zur Ableitung, XChaCha20-Poly1305
//! zum Verschlüsseln). Ein Passwortwechsel verschlüsselt nur den Schlüssel neu, die
//! Datenbank und alle Sicherungen bleiben mit demselben Schlüssel lesbar.

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{Key, XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};

pub type DbKey = [u8; 32];

/// Crockford-Base32 ohne leicht verwechselbare Zeichen (kein I, L, O, U).
const CODE_ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LAENGE: usize = 24;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Argon2Parameter {
    pub m_kib: u32,
    pub t: u32,
    pub p: u32,
}

impl Default for Argon2Parameter {
    fn default() -> Self {
        // 64 MiB, 3 Durchläufe: auf einem älteren Rechner etwa eine halbe Sekunde.
        Self { m_kib: 64 * 1024, t: 3, p: 1 }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Verpackt {
    salt: String,
    nonce: String,
    daten: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Schluesseldatei {
    pub version: u32,
    pub argon2: Argon2Parameter,
    pub passwort: Verpackt,
    pub wiederherstellung: Verpackt,
}

#[derive(Debug, thiserror::Error)]
pub enum KryptoFehler {
    #[error("Das Passwort ist falsch.")]
    FalschesPasswort,
    #[error("Der Wiederherstellungscode ist falsch.")]
    FalscherCode,
    #[error("Die Schlüsseldatei ist beschädigt: {0}")]
    Beschaedigt(String),
    #[error("Zufallszahlen nicht verfügbar: {0}")]
    Zufall(String),
}

fn zufall<const N: usize>() -> Result<[u8; N], KryptoFehler> {
    let mut buf = [0u8; N];
    getrandom::fill(&mut buf).map_err(|e| KryptoFehler::Zufall(e.to_string()))?;
    Ok(buf)
}

fn ableiten(geheimnis: &[u8], salt: &[u8], p: &Argon2Parameter) -> Result<[u8; 32], KryptoFehler> {
    let params = Params::new(p.m_kib, p.t, p.p, Some(32))
        .map_err(|e| KryptoFehler::Beschaedigt(e.to_string()))?;
    let mut out = [0u8; 32];
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(geheimnis, salt, &mut out)
        .map_err(|e| KryptoFehler::Beschaedigt(e.to_string()))?;
    Ok(out)
}

fn verpacken(db_key: &DbKey, geheimnis: &[u8], p: &Argon2Parameter) -> Result<Verpackt, KryptoFehler> {
    let salt = zufall::<16>()?;
    let nonce = zufall::<24>()?;
    let kek = ableiten(geheimnis, &salt, p)?;
    let cipher = XChaCha20Poly1305::new(Key::from_slice(&kek));
    let daten = cipher
        .encrypt(XNonce::from_slice(&nonce), db_key.as_slice())
        .map_err(|e| KryptoFehler::Beschaedigt(e.to_string()))?;
    Ok(Verpackt { salt: hex::encode(salt), nonce: hex::encode(nonce), daten: hex::encode(daten) })
}

fn entpacken(v: &Verpackt, geheimnis: &[u8], p: &Argon2Parameter) -> Result<Option<DbKey>, KryptoFehler> {
    let dec = |s: &str| hex::decode(s).map_err(|e| KryptoFehler::Beschaedigt(e.to_string()));
    let salt = dec(&v.salt)?;
    let nonce = dec(&v.nonce)?;
    let daten = dec(&v.daten)?;
    if nonce.len() != 24 {
        return Err(KryptoFehler::Beschaedigt("Nonce hat falsche Länge".into()));
    }
    let kek = ableiten(geheimnis, &salt, p)?;
    let cipher = XChaCha20Poly1305::new(Key::from_slice(&kek));
    match cipher.decrypt(XNonce::from_slice(&nonce), daten.as_slice()) {
        Ok(klar) => {
            let key: DbKey = klar
                .try_into()
                .map_err(|_| KryptoFehler::Beschaedigt("Schlüssel hat falsche Länge".into()))?;
            Ok(Some(key))
        }
        Err(_) => Ok(None),
    }
}

/// Erzeugt einen neuen Wiederherstellungscode, z. B. `7K2M-QX9P-...` (24 Zeichen).
fn neuer_code() -> Result<String, KryptoFehler> {
    let bytes = zufall::<CODE_LAENGE>()?;
    // 32 teilt 256, daher ist `b % 32` gleichverteilt.
    let zeichen: Vec<char> = bytes.iter().map(|b| CODE_ALPHABET[(b % 32) as usize] as char).collect();
    Ok(zeichen.chunks(4).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>().join("-"))
}

/// Macht einen eingetippten Code vergleichbar: Großbuchstaben, ohne Bindestriche und
/// Leerzeichen, verwechselbare Zeichen ersetzt (O → 0, I/L → 1).
pub fn code_normalisieren(eingabe: &str) -> String {
    eingabe
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| match c.to_ascii_uppercase() {
            'O' => '0',
            'I' | 'L' => '1',
            x => x,
        })
        .collect()
}

pub struct Einrichtung {
    pub db_key: DbKey,
    pub wiederherstellungscode: String,
    pub datei: Schluesseldatei,
}

pub fn einrichten(passwort: &str) -> Result<Einrichtung, KryptoFehler> {
    einrichten_mit(passwort, Argon2Parameter::default())
}

pub fn einrichten_mit(passwort: &str, p: Argon2Parameter) -> Result<Einrichtung, KryptoFehler> {
    let db_key = zufall::<32>()?;
    let code = neuer_code()?;
    let datei = Schluesseldatei {
        version: 1,
        passwort: verpacken(&db_key, passwort.as_bytes(), &p)?,
        wiederherstellung: verpacken(&db_key, code_normalisieren(&code).as_bytes(), &p)?,
        argon2: p,
    };
    Ok(Einrichtung { db_key, wiederherstellungscode: code, datei })
}

pub fn mit_passwort(datei: &Schluesseldatei, passwort: &str) -> Result<DbKey, KryptoFehler> {
    entpacken(&datei.passwort, passwort.as_bytes(), &datei.argon2)?.ok_or(KryptoFehler::FalschesPasswort)
}

pub fn mit_code(datei: &Schluesseldatei, code: &str) -> Result<DbKey, KryptoFehler> {
    entpacken(&datei.wiederherstellung, code_normalisieren(code).as_bytes(), &datei.argon2)?
        .ok_or(KryptoFehler::FalscherCode)
}

/// Verschlüsselt den Datenbankschlüssel mit einem neuen Passwort; der
/// Wiederherstellungscode bleibt gültig.
pub fn passwort_setzen(datei: &mut Schluesseldatei, db_key: &DbKey, neues: &str) -> Result<(), KryptoFehler> {
    datei.passwort = verpacken(db_key, neues.as_bytes(), &datei.argon2)?;
    Ok(())
}

/// Erzeugt einen neuen Wiederherstellungscode; der alte wird damit ungültig.
pub fn code_erneuern(datei: &mut Schluesseldatei, db_key: &DbKey) -> Result<String, KryptoFehler> {
    let code = neuer_code()?;
    datei.wiederherstellung = verpacken(db_key, code_normalisieren(&code).as_bytes(), &datei.argon2)?;
    Ok(code)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn schnell() -> Argon2Parameter {
        Argon2Parameter { m_kib: 1024, t: 1, p: 1 }
    }

    #[test]
    fn passwort_und_code_liefern_denselben_schluessel() {
        let e = einrichten_mit("geheim", schnell()).unwrap();
        assert_eq!(mit_passwort(&e.datei, "geheim").unwrap(), e.db_key);
        assert_eq!(mit_code(&e.datei, &e.wiederherstellungscode).unwrap(), e.db_key);
    }

    #[test]
    fn falsches_passwort_und_falscher_code_werden_abgelehnt() {
        let e = einrichten_mit("geheim", schnell()).unwrap();
        assert!(matches!(mit_passwort(&e.datei, "falsch"), Err(KryptoFehler::FalschesPasswort)));
        assert!(matches!(mit_code(&e.datei, "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA"), Err(KryptoFehler::FalscherCode)));
    }

    #[test]
    fn code_ist_tippfehlertolerant() {
        let e = einrichten_mit("geheim", schnell()).unwrap();
        let klein_ohne_striche = e.wiederherstellungscode.replace('-', " ").to_lowercase();
        assert_eq!(mit_code(&e.datei, &klein_ohne_striche).unwrap(), e.db_key);
        assert_eq!(code_normalisieren("o0-iL"), "0011");
    }

    #[test]
    fn code_hat_24_zeichen_in_6_gruppen() {
        let e = einrichten_mit("x", schnell()).unwrap();
        let gruppen: Vec<_> = e.wiederherstellungscode.split('-').collect();
        assert_eq!(gruppen.len(), 6);
        assert!(gruppen.iter().all(|g| g.len() == 4));
    }

    #[test]
    fn passwortwechsel_behaelt_schluessel_und_code() {
        let mut e = einrichten_mit("alt", schnell()).unwrap();
        passwort_setzen(&mut e.datei, &e.db_key, "neu").unwrap();
        assert!(mit_passwort(&e.datei, "alt").is_err());
        assert_eq!(mit_passwort(&e.datei, "neu").unwrap(), e.db_key);
        assert_eq!(mit_code(&e.datei, &e.wiederherstellungscode).unwrap(), e.db_key);
    }

    #[test]
    fn neuer_code_ersetzt_den_alten() {
        let mut e = einrichten_mit("geheim", schnell()).unwrap();
        let neu = code_erneuern(&mut e.datei, &e.db_key).unwrap();
        assert_ne!(neu, e.wiederherstellungscode);
        assert!(mit_code(&e.datei, &e.wiederherstellungscode).is_err());
        assert_eq!(mit_code(&e.datei, &neu).unwrap(), e.db_key);
        assert_eq!(mit_passwort(&e.datei, "geheim").unwrap(), e.db_key);
    }

    #[test]
    fn schluesseldatei_uebersteht_json() {
        let e = einrichten_mit("geheim", schnell()).unwrap();
        let json = serde_json::to_string(&e.datei).unwrap();
        let zurueck: Schluesseldatei = serde_json::from_str(&json).unwrap();
        assert_eq!(mit_passwort(&zurueck, "geheim").unwrap(), e.db_key);
    }
}
