//! Which browser Raya runs in, and which features it can use there. The glue reports facts it probed (user agent,
//! Brave's `navigator.brave`, which `chrome.*` / `browser.*` APIs exist); the choices are made here.
//! Nothing here assumes an API exists because of the browser's name: the probed facts win over the name.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Browser {
    Chrome,
    Edge,
    Brave,
    Firefox,
    Safari,
    Unknown,
}

/// What the glue found by probing, not by name.
#[derive(Clone, Copy, Debug, Default)]
pub struct Probe<'a> {
    pub user_agent: &'a str,
    /// `navigator.brave` exists (Brave hides its name from the user agent).
    pub has_navigator_brave: bool,
    pub has_debugger_api: bool,
    pub has_side_panel_api: bool,
    pub has_sidebar_action_api: bool,
    pub has_offscreen_api: bool,
    pub has_scripting_api: bool,
}

pub fn detect_browser(p: &Probe) -> Browser {
    let ua = p.user_agent;
    if p.has_navigator_brave {
        return Browser::Brave;
    }
    if ua.contains("Firefox/") {
        return Browser::Firefox;
    }
    if ua.contains("Edg/") {
        return Browser::Edge;
    }
    if ua.contains("Chrome/") {
        return Browser::Chrome;
    }
    if ua.contains("Safari/") {
        return Browser::Safari;
    }
    Browser::Unknown
}

/// How the agent drives a page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Driver {
    /// Full CDP over chrome.debugger: the outline builder's DOMSnapshot and AX capture work as designed.
    Cdp,
    /// No debugger API: content-script capture only (reduced fidelity; the glue must supply the capture).
    ContentScript,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PanelHost {
    SidePanel,
    SidebarAction,
    /// No side UI API: open the panel page in a tab or popup window.
    Tab,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Plan {
    pub browser: Browser,
    pub driver: Driver,
    pub panel: PanelHost,
    /// Screenshots/blobs via an offscreen document; otherwise the glue uses a worker-safe path.
    pub offscreen: bool,
    /// Brave Shields can block requests and randomize canvas/audio fingerprints: capture must not depend on them.
    pub shields_note: bool,
}

pub fn plan(p: &Probe) -> Plan {
    let browser = detect_browser(p);
    Plan {
        browser,
        driver: if p.has_debugger_api { Driver::Cdp } else { Driver::ContentScript },
        panel: if p.has_side_panel_api {
            PanelHost::SidePanel
        } else if p.has_sidebar_action_api {
            PanelHost::SidebarAction
        } else {
            PanelHost::Tab
        },
        offscreen: p.has_offscreen_api,
        shields_note: browser == Browser::Brave,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHROME: &str = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
    const EDGE: &str = "Mozilla/5.0 AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36 Edg/125.0.0.0";
    const FIREFOX: &str = "Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0";
    const SAFARI: &str = "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

    fn chromium(ua: &str) -> Probe<'_> {
        Probe { user_agent: ua, has_debugger_api: true, has_side_panel_api: true, has_offscreen_api: true, has_scripting_api: true, ..Default::default() }
    }

    #[test]
    fn detects_each_browser() {
        assert_eq!(detect_browser(&chromium(CHROME)), Browser::Chrome);
        assert_eq!(detect_browser(&chromium(EDGE)), Browser::Edge);
        assert_eq!(detect_browser(&Probe { user_agent: FIREFOX, ..Default::default() }), Browser::Firefox);
        assert_eq!(detect_browser(&Probe { user_agent: SAFARI, ..Default::default() }), Browser::Safari);
        assert_eq!(detect_browser(&Probe::default()), Browser::Unknown);
    }

    #[test]
    fn brave_looks_like_chrome_in_the_user_agent_and_is_found_by_its_probe() {
        let p = Probe { has_navigator_brave: true, ..chromium(CHROME) };
        assert_eq!(detect_browser(&p), Browser::Brave);
        let pl = plan(&p);
        assert!(pl.shields_note);
        assert_eq!(pl.driver, Driver::Cdp);
    }

    #[test]
    fn chromium_gets_the_full_plan() {
        let pl = plan(&chromium(CHROME));
        assert_eq!((pl.driver, pl.panel, pl.offscreen, pl.shields_note), (Driver::Cdp, PanelHost::SidePanel, true, false));
    }

    #[test]
    fn firefox_falls_back_without_debugger_or_side_panel() {
        let p = Probe { user_agent: FIREFOX, has_sidebar_action_api: true, has_scripting_api: true, ..Default::default() };
        let pl = plan(&p);
        assert_eq!((pl.driver, pl.panel, pl.offscreen), (Driver::ContentScript, PanelHost::SidebarAction, false));
    }

    #[test]
    fn safari_falls_back_to_a_tab() {
        let pl = plan(&Probe { user_agent: SAFARI, has_scripting_api: true, ..Default::default() });
        assert_eq!((pl.driver, pl.panel), (Driver::ContentScript, PanelHost::Tab));
    }

    #[test]
    fn probed_facts_beat_the_name() {
        // A Chromium build that removed the debugger API must not be planned as CDP.
        let p = Probe { has_debugger_api: false, ..chromium(CHROME) };
        assert_eq!(plan(&p).driver, Driver::ContentScript);
    }
}
