//! What a site is: port of site.ts. A hand-rolled URL parse for the http(s) addresses captures carry:
//! the host as the address bar shows it, lower case, without a trailing dot or a leading `www.`, with the port
//! when it is not the scheme's default.

fn default_port(scheme: &str) -> Option<u16> {
    match scheme {
        "http" | "ws" => Some(80),
        "https" | "wss" => Some(443),
        "ftp" => Some(21),
        _ => None,
    }
}

pub fn site_of(address: &str) -> String {
    let Some(scheme_end) = address.find("://") else {
        return String::new();
    };
    let scheme = address[..scheme_end].to_ascii_lowercase();
    let rest = &address[scheme_end + 3..];
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    // Strip any userinfo.
    let host_port = authority.rsplit('@').next().unwrap_or("");
    if host_port.is_empty() {
        return String::new();
    }
    let (host, port) = if let Some(stripped) = host_port.strip_prefix('[') {
        // An IPv6 literal: [::1]:8080. JavaScript's URL.hostname keeps the brackets.
        match stripped.find(']') {
            Some(end) => {
                let host = &host_port[..end + 2];
                let port = stripped[end + 1..].strip_prefix(':').and_then(|p| p.parse::<u16>().ok());
                (host.to_string(), port)
            }
            None => return String::new(),
        }
    } else if let Some(colon) = host_port.rfind(':') {
        match host_port[colon + 1..].parse::<u16>() {
            Ok(p) => (host_port[..colon].to_string(), Some(p)),
            Err(_) => (host_port.to_string(), None),
        }
    } else {
        (host_port.to_string(), None)
    };
    let mut host = host.to_ascii_lowercase();
    if host.is_empty() {
        return String::new();
    }
    if let Some(stripped) = host.strip_suffix('.') {
        host = stripped.to_string();
    }
    if let Some(stripped) = host.strip_prefix("www.") {
        host = stripped.to_string();
    }
    match port {
        Some(p) if default_port(&scheme) != Some(p) => format!("{host}:{p}"),
        _ => host,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_as_the_address_bar_shows_it() {
        assert_eq!(site_of("https://www.Example.com/path?q=1"), "example.com");
        assert_eq!(site_of("http://localhost:8787/form.html"), "localhost:8787");
        assert_eq!(site_of("https://example.com:443/"), "example.com");
        assert_eq!(site_of("http://example.com:8080"), "example.com:8080");
        assert_eq!(site_of("https://sub.example.com./"), "sub.example.com");
        assert_eq!(site_of("not a url"), "");
    }
}
