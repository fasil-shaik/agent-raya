//! FNV-1a, 32 bits, as hex: port of hash.ts. Like the TypeScript original, it hashes UTF-16 code units.

pub fn fingerprint(text: &str) -> String {
    let mut h: u32 = 0x811c9dc5;
    for unit in text.encode_utf16() {
        h ^= unit as u32;
        h = h.wrapping_mul(0x01000193);
    }
    format!("{h:08x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_reference_values() {
        // Computed with the TypeScript implementation.
        assert_eq!(fingerprint(""), "811c9dc5");
        assert_eq!(fingerprint("a"), "e40c292c");
        assert_eq!(fingerprint("Hello, world"), "94d8f9bd");
    }
}
