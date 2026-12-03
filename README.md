# tauri-utils

Independent utilities used across Tauri + TypeScript projects.

| Package | Summary |
|---|---|
| [`@the_dissidents/tauri-debug`](./packages/debug) | Assertions, console logging, Tauri log-plugin bridge, and source-location transforms. |
| [`@the_dissidents/tauri-keybinding`](./packages/keybinding) | Generic context-aware keybindings, chords, conflict detection, and persisted keymaps. |
| [`@the_dissidents/local-deps`](./packages/local-deps) | Small CLI that toggles local package overrides in a consuming pnpm project. |

This repository is standalone. Host applications consume the packages and keep
their own thin integration shims.

## Development

```sh
pnpm install
pnpm check
pnpm test
pnpm build
pnpm dev      # tsc --watch for the library packages
```

Each package compiles with `tsc` to `dist/`; see its own README for usage.
