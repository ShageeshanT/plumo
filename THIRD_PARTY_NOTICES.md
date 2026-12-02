# Third-party notices

Plumo's installer bundles these open-source libraries. Each remains under its own licence;
the full licence texts ship inside the packages listed in `package.json` and `src-tauri/Cargo.toml`.

| Library | Used for | Licence |
|---|---|---|
| [Tauri](https://tauri.app) | the desktop window and the bridge to Rust | MIT or Apache-2.0 |
| [DuckDB](https://duckdb.org) | the local database that runs every query | MIT |
| [React](https://react.dev) | the interface | MIT |
| [Radix UI](https://www.radix-ui.com) | menus, dialogs and other accessible controls | MIT |
| [Apache ECharts](https://echarts.apache.org) | charts | Apache-2.0 |
| [Tabler Icons](https://tabler.io/icons) | icons | MIT |
| [Inter](https://rsms.me/inter/) | the typeface | SIL Open Font License 1.1 |
| [calamine](https://github.com/tafia/calamine) | reading Excel and OpenDocument files | MIT |

## Downloaded on request

The private AI is not part of the installer. When the user chooses **Download and set up**, Plumo
downloads these into its data folder (`%LOCALAPPDATA%\dev.plumo.app\local`) and runs them on the
user's computer only.

| Component | Used for | Licence |
|---|---|---|
| [llama.cpp](https://github.com/ggml-org/llama.cpp) `llama-server`, release b12927, Windows CPU build | runs the private AI's model on 127.0.0.1 | MIT |
| [Qwen3.5-4B](https://huggingface.co/Qwen) (Q4_K_M GGUF from [unsloth/Qwen3.5-4B-GGUF](https://huggingface.co/unsloth/Qwen3.5-4B-GGUF)) | the private AI's model | Apache-2.0 |

llama.cpp: Copyright (c) 2023-2026 The ggml authors, MIT License. Its Windows build includes the
LLVM OpenMP runtime (`libomp.dll`, Apache-2.0 with LLVM exception), whose licence file is unpacked
next to `llama-server.exe`. Qwen3.5-4B: Copyright Alibaba Cloud (Qwen team), licensed under the Apache
License, Version 2.0.

Apache ECharts: Copyright 2017-2026 The Apache Software Foundation. This product includes
software developed at The Apache Software Foundation (https://www.apache.org/).
