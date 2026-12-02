# tauri-utils

Draft extraction of utilities that are useful across Tauri + TypeScript
projects:

| Package | Purpose |
|---|---|
| `@the_dissidents/tauri-debug` | assertions (`assert` / `early` / `never`), console logging, Tauri log-plugin bridge, source-location Vite transforms |
| `@the_dissidents/tauri-keybinding` | context-aware keybindings, chord matching, conflict detection, persisted keymaps, command contract |
| `@the_dissidents/local-deps` | small CLI that toggles local package links in a consuming pnpm project |

This repository is intentionally **standalone** and not part of `subtle`.
`subtle` should consume the packages and keep thin shims at its existing
import paths.

## Dependency policy

Tauri packages, Zod, and `tauri-debug` are **peer dependencies** so the host
application owns the versions and there is one shared `Debug` singleton:

- `tauri-debug` peers: `@tauri-apps/api`, `@tauri-apps/plugin-log`, plus
  optional `vite` / `svelte` for the build transforms.
- `tauri-keybinding` peers: `@tauri-apps/api`, `@tauri-apps/plugin-fs`,
  `@tauri-apps/plugin-os`, `zod`, `@the_dissidents/tauri-debug`.

Pure helpers such as `object-inspect`, Babel, `magic-string` and `zimmerframe`
are regular dependencies of `tauri-debug`.

## Development

```sh
pnpm install
pnpm check
pnpm test
pnpm build
pnpm dev      # tsc --watch for the library packages
```

Each package compiles with `tsc` to `dist/`.

## `tauri-debug`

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

`Debug.assert` is transformed by `debugInfoTS()` / `debugInfoSvelte()` so the
released, minified build still reports file/line. `injectDebugInfo()` is the
framework-agnostic transform for packages that need to bake locations into
their own `dist`.

### Vite setup

```ts
import { debugInfoSvelte, debugInfoTS } from '@the_dissidents/tauri-debug/vite-plugins';

export default defineConfig({
  plugins: [debugInfoSvelte(), debugInfoTS(), svelte()],
});
```

## `tauri-keybinding`

```ts
import {
  CommandBinding,
  KeybindingManager,
  type BindableCommand,
} from '@the_dissidents/tauri-keybinding';

type UIFocus = 'Table' | 'Timeline' | 'Other';

export class Command implements BindableCommand<UIFocus> {
  constructor(
    public name: string,
    public bindings: CommandBinding<UIFocus>[],
  ) {}
  get isApplicable() { return true; }
  async start() { return true; }
  async end() {}
}

export const KeybindingManager =
  new KeybindingManager<UIFocus, Command>({
    contexts: ['Table', 'Timeline', 'Other'],
    getContext: () => /* the app's current focus */ 'Table',
    getActiveCommands: () => activeCommands,
    startCommand: (command, key) => command.start(),
    endCommand: (command) => command.end(),
    onChordNotFound: (sequence) => console.info('not found', sequence),
    onChordWaiting: (sequence) => console.info('waiting for', sequence),
  });

KeybindingManager.register({ play: new Command('play', [
  CommandBinding.from<UIFocus>(['Space'], ['Table', 'Timeline']),
]) });
await KeybindingManager.init();
```

The package imports `Debug` directly, so logging and assertions share the host
configuration. `keybinding.json` is read/written in `BaseDirectory.AppConfig`
by default; pass `storage` to override it (useful for tests or non-Tauri hosts).

### Chords

The engine supports multi-step sequences (`Control+K`, `Control+C`, ...).
Two pieces make chording usable:

- `chordTimeout` (default `2000` ms) resets a half-entered sequence and calls
  `onChordTimeout`.
- `KeySequenceRecorder` is the input-side helper for the keybinding editor. It
  accumulates keys, commits when the user pauses (or via `commit()`), and
  returns the complete sequence:

```ts
import { KeySequenceRecorder } from '@the_dissidents/tauri-keybinding';

const recorder = new KeySequenceRecorder({
  timeout: 1200,
  maxLength: 4,
  onCommit: (sequence) => {
    // `sequence` is the full chord, e.g. [Control+K, Control+C].
  },
});

input.addEventListener('keydown', (event) => {
  event.preventDefault();
  const result = recorder.handleKeyDown(event);
  if (result.type === 'pending') {
    showPendingSequence(result.sequence);
  }
});
```

`reset()` clears the pending sequence; `dispose()` clears the internal timer.
The recorder deliberately does not reserve Escape/Backspace, so those keys
remain bindable; the host dialog should provide explicit clear/done buttons.

When integrating with subtle's `KeybindingInputDialog`, replace the current
single-step assignment (`key = bindings?.sequence[0]`) with a recorder, display
`recorder.sequence` (joined with spaces) while pending, and on commit assign
the whole `result.sequence` to the binding. Call `recorder.dispose()` when the
dialog unmounts. The manager's `onChordWaiting` / `onChordTimeout` callbacks
can drive the status-bar messages.

`UICommand` itself is intentionally left in the host application for now: it
also deals with Tauri native menus, localized names and `overlayMenu`. The
package only requires the `BindableCommand` contract, so `UICommand` can
implement it directly.

## `subtle` integration sketch

`subtle` keeps `src/lib/Debug.ts` and `src/lib/frontend/Keybinding.ts` as thin
facades:

```ts
// src/lib/Debug.ts
export { Debug, LogLevel, LogLevelFilter } from '@the_dissidents/tauri-debug';

// src/lib/frontend/Keybinding.ts
export class CommandBinding extends GenericCommandBinding<UIFocus> {}
export const KeybindingManager =
  new GenericKeybindingManager<UIFocus, AnyUICommand>({ /* ... */ });
```

That keeps the existing ~100 import sites unchanged while the implementation
and tests live here.

## `local-deps`

A minimal opt-in helper for consuming projects. The project provides
`local-deps.config.json`:

```json
{
  "packages": {
    "@the_dissidents/tauri-debug": "../tauri-utils/packages/debug",
    "@the_dissidents/tauri-keybinding": "../tauri-utils/packages/keybinding"
  }
}
```

Then:

```sh
pnpm local-deps on    # pnpm link the listed package directories
pnpm local-deps off   # remove the links and restore from the lockfile
```

`on` snapshots `package.json`, `pnpm-lock.yaml` and `pnpm-workspace.yaml` and
restores them after `pnpm link`, because pnpm 12 otherwise writes `link:`
entries into them. Normal installs in projects that do not run this command
are unaffected. The local repositories still need their own `pnpm install` and
build/watch process; this helper only toggles the links.

## Known TODOs

- Add an actual build step that runs `injectDebugInfo` over the compiled
  `tauri-keybinding` output so its internal assertions keep source locations
  in published builds.
- Move the `UICommand` lifecycle (`call` / `start` / `end` / activated state)
  into the keybinding package once the menu boundary is settled.
- Add `publint`/`attw` checks and publish scripts.
