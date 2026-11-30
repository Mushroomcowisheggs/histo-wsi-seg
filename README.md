# Histological Whole-Slide Image Segmentation Pipeline (`histo-wsi-seg`)

Standalone WebUI and orchestration workbench for histological whole-slide image (WSI) segmentation workflows — covering data preparation, model training, inference & stitching, and quantitative evaluation/morphometry.

## Design Principles
1. **Stage-Driven UI**: Top-level stage tabs + shared header context + full-width vertical step cards (accordion flow).
2. **Code-Parity Freedom**: Schema-driven step forms with collapsible advanced parameters, CLI/env pass-through, and live equivalent command & YAML snapshots.
3. **Modular & Extensible**: Clean adapter/registry interfaces for registering WSI preprocessing, training, inference, and evaluation modules independently.

## Quick Start

### Option A: Node.js / npm (Zero npm install required)
```powershell
npm start              # Launch server & open browser
npm run dev            # Launch with uvicorn --reload
npm run check          # Syntax-check JS frontend & Python backend
```

### Option B: Direct Python
```powershell
python app.py
```

## Directory Layout
```text
histo-wsi-seg/
├── app.py                  # Entry point (launches FastAPI server & WebUI)
├── config.yaml             # Workspace & runtime configuration
├── requirements.txt        # Lightweight workbench dependencies
├── start.mjs               # Zero-dependency Node.js launcher
├── backend/                # FastAPI server, dynamic registry, runner, stage definitions
│   └── adapters/           # Pipeline step adapters and command builders
├── frontend/               # Native ES Module JS WebUI
│   ├── css/
│   └── js/
├── recipes/                # Saved YAML/JSON pipeline recipes
└── workspace/              # Runtime artifacts (runs, models, outputs)
```
