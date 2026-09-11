use ndb_oui::OuiDb;
use once_cell::sync::Lazy;

static OUI_DB: Lazy<OuiDb> = Lazy::new(OuiDb::bundled);

/// Look up the manufacturer name for a MAC address (e.g., "AA:BB:CC:DD:EE:FF").
///
/// Returns the full company name when the database has one, falling back to the
/// Wireshark short name otherwise.  Returns `None` if the OUI is not registered
/// (including locally-administered / randomised MACs).
pub fn lookup_manufacturer(mac: &str) -> Option<String> {
    let entry = OUI_DB.lookup(mac)?;
    Some(
        entry
            .vendor_detail
            .clone()
            .unwrap_or_else(|| entry.vendor.clone()),
    )
}
