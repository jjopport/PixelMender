# PixelMender

**Mend broken pixels. Keep images private.**

PixelMender is a privacy-first pixel-art cleanup tool that runs entirely in the
browser with Rust and WebAssembly. Input images are processed locally and are
never uploaded to a processing server.

## Features

- Runs locally in a Web Worker using WebAssembly
- Drag-and-drop, file picker, and clipboard paste
- Automatic or manual source pixel-size detection
- 0–256 color control, including a no-quantization preserve mode
- Content-aware quick presets for automatic recovery, mixed scenes, balanced cleanup, and sprites
- Aspect-ratio-safe uniform grid processing for production-ready exports
- Advanced grid detection, line walking, fallback, and color tuning
- Predictable export sizing with true-grid or nearest-neighbor integer scaling
- Custom palette input as hex colors or a palette PNG
- Crisp before/after preview and PNG download
- Settings persist in the browser
- No account, backend, analytics, or image upload API

## Privacy model

GitHub Pages serves only the static HTML, CSS, JavaScript, and WASM files. The
selected image is read with the browser File API, transferred to a local Web
Worker, processed in memory, and returned as a local Blob URL. PixelMender does
not include an endpoint that receives images.

## Local development

Requirements:

- Rust stable with the `wasm32-unknown-unknown` target
- `wasm-pack`
- Any static HTTP server

Build the WASM package:

```powershell
wasm-pack build --target web --out-dir web/pkg --release
```

Serve the `web` directory. For example:

```powershell
python -m http.server 8080 --directory web
```

Then open `http://127.0.0.1:8080`.

## Deployment

`.github/workflows/pages.yml` builds the WASM package and publishes `web/` to
GitHub Pages on each push to `main`. In the GitHub repository settings, select
**Settings → Pages → Source → GitHub Actions** once before the first deployment.

## License and attribution

PixelMender is released under the MIT License. The image-processing engine uses
[`spritefusion-pixel-snapper`](https://github.com/Hugo-Dz/spritefusion-pixel-snapper),
also released under the MIT License. Version 1.0.0 is vendored locally with a
small PixelMender-specific extension that exposes its existing tuning values to
WASM and permits `0` colors to skip quantization. See
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
