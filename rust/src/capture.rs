//! Capture payload types: port of the data half of perception/capture.ts (the CDP reading itself is JS glue).

use serde::Deserialize;
use std::collections::HashMap;

use crate::ax::AXNode;
use crate::layout::RawSnapshot;

/// DOM facts about a text field, read to decide masking (input type, autocomplete, name).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct FieldFacts {
    #[serde(default)]
    pub tag: String,
    #[serde(rename = "type", default)]
    pub field_type: Option<String>,
    #[serde(default)]
    pub autocomplete: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct FrameCapture {
    #[serde(rename = "frameId")]
    pub frame_id: String,
    #[serde(rename = "sessionId", default)]
    pub session_id: Option<String>,
    #[serde(rename = "parentFrameId", default)]
    pub parent_frame_id: Option<String>,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub depth: u32,
    #[serde(rename = "loaderId", default)]
    pub loader_id: String,
    #[serde(rename = "adFrame", default)]
    pub ad_frame: bool,
    /// The owner iframe element in the parent frame's document; null for the main frame.
    #[serde(rename = "ownerBackendNodeId", default)]
    pub owner_backend_node_id: Option<u64>,
    pub status: String,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub nodes: Vec<AXNode>,
    /// Keyed by backend node ID.
    #[serde(default)]
    pub fields: HashMap<u64, FieldFacts>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Viewport {
    #[serde(rename = "scrollX")]
    pub scroll_x: f64,
    #[serde(rename = "scrollY")]
    pub scroll_y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(rename = "contentWidth")]
    pub content_width: f64,
    #[serde(rename = "contentHeight")]
    pub content_height: f64,
    /// Device pixels per CSS pixel. Absent in captures recorded before it was read: 1.
    #[serde(default)]
    pub scale: Option<f64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Capture {
    #[serde(rename = "tabId")]
    pub tab_id: u64,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub frames: Vec<FrameCapture>,
    #[serde(default)]
    pub viewport: Option<Viewport>,
    /// The raw layout snapshot of each session (key: session ID, '' for the root), when it was captured.
    #[serde(default)]
    pub layout: Option<HashMap<String, RawSnapshot>>,
    #[serde(rename = "layoutError", default)]
    pub layout_error: Option<String>,
    #[serde(default)]
    pub ms: u64,
}
