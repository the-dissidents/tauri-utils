# `@the_dissidents/tauri-debug`

Debug assertions, console logging, and Tauri log-plugin integration for Tauri
webviews.

## Install

```sh
pnpm add @the_dissidents/tauri-debug
```

Peer dependencies: `@tauri-apps/api`, `@tauri-apps/plugin-log`, and optionally
`vite` / `svelte` when using the build transforms.

## Usage

```ts
import { Debug, configureDebug, LogLevelFilter } from '@the_dissidents/tauri-debug';

// Optional; defaults already use the Tauri log plugin and the Rust command
// named `set_log_filter_level`.
configureDebug({ filterLevel: LogLevelFilter.Debug });

await Debug.init();
Debug.filterLevel = LogLevelFilter.Warn;
await Debug.info('hello', { some: 'object' });
Debug.assert(value !== null, 'value must not be null');
```

`Debug` is a shared singleton, so a host application can configure it once and
other packages can log through the same instance. `createDebug()` is available
for isolated instances and tests.

## Source locations

`Debug.assert` / `Debug.early` normally receive source information from the Vite
transform. Add the plugins before `vite-plugin-svelte`:

```ts
import { debugInfoSvelte, debugInfoTS } from '@the_dissidents/tauri-debug/vite-plugins';

export default defineConfig({
  plugins: [debugInfoSvelte(), debugInfoTS(), svelte()],
});
```

`injectDebugInfo()` is the framework-agnostic transform for packages that need
to bake locations into their own compiled output.

## Low-level pieces

- `tauriLogBackend()` wraps `plugin:log|log` and the Tauri log plugin.
- `defaultFormatData()` / `defaultFormatPrelude()` are overridable.
- `configureDebug()` replaces the configuration of the shared instance in
  place, so already-imported `Debug` references stay valid.
