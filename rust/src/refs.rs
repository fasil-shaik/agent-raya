//! Refs: a durable label bound to (session, frame, document, backend node): the assigning half of refs.ts.
//! Revalidation and epochs live with the session machinery, which is JS glue.

use std::collections::HashMap;

pub struct RefRegistry {
    prefix: String,
    counter: u64,
    by_key: HashMap<String, String>,
}

impl RefRegistry {
    pub fn new(prefix: &str) -> Self {
        RefRegistry { prefix: prefix.to_string(), counter: 0, by_key: HashMap::new() }
    }

    /// The ref for a node: the existing one if this node in this document already has one, else a new label.
    pub fn assign(
        &mut self,
        tab_id: u64,
        session_id: Option<&str>,
        frame_id: &str,
        loader_id: &str,
        backend_node_id: u64,
    ) -> String {
        let key = format!("{}|{}|{}|{}|{}", tab_id, session_id.unwrap_or(""), frame_id, loader_id, backend_node_id);
        if let Some(existing) = self.by_key.get(&key) {
            return existing.clone();
        }
        self.counter += 1;
        let ref_ = format!("{}{}", self.prefix, self.counter);
        self.by_key.insert(key, ref_.clone());
        ref_
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assigns_in_order_and_reuses() {
        let mut r = RefRegistry::new("e");
        assert_eq!(r.assign(1, Some("s"), "f", "l", 10), "e1");
        assert_eq!(r.assign(1, Some("s"), "f", "l", 11), "e2");
        assert_eq!(r.assign(1, Some("s"), "f", "l", 10), "e1");
        assert_eq!(r.assign(2, Some("s"), "f", "l", 10), "e3");
    }
}
