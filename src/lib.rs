//! WebAssembly boundary for PixelMender.

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

/// Clean an encoded PNG or JPEG entirely inside the browser.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen]
pub fn mend_image(
    input_bytes: &[u8],
    color_count: Option<u32>,
    pixel_size_override: Option<f64>,
    palette_hex: Option<String>,
    max_kmeans_iterations: u32,
    peak_threshold_multiplier: f64,
    peak_distance_filter: u32,
    walker_search_window_ratio: f64,
    walker_min_search_window: f64,
    walker_strength_threshold: f64,
    min_cuts_per_axis: u32,
    fallback_target_segments: u32,
    max_step_ratio: f64,
    uniform_grid: bool,
) -> Result<Vec<u8>, JsValue> {
    let options = spritefusion_pixel_snapper::ProcessingOptions {
        max_kmeans_iterations: max_kmeans_iterations as usize,
        peak_threshold_multiplier,
        peak_distance_filter: peak_distance_filter as usize,
        walker_search_window_ratio,
        walker_min_search_window,
        walker_strength_threshold,
        min_cuts_per_axis: min_cuts_per_axis as usize,
        fallback_target_segments: fallback_target_segments as usize,
        max_step_ratio,
        uniform_grid,
    };
    spritefusion_pixel_snapper::process_image_with_options(
        input_bytes,
        color_count,
        pixel_size_override,
        palette_hex,
        options,
    )
    .map_err(JsValue::from)
}
