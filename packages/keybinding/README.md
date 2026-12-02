# `@the_dissidents/tauri-keybinding`

Context-aware keybindings for Tauri apps: chord matching, conflict detection,
persisted keymaps, and a minimal command contract.

## Install

```sh
pnpm add @the_dissidents/tauri-keybinding
```

Peer dependencies: `@tauri-apps/api`, `@tauri-apps/plugin-fs`,
`@tauri-apps/plugin-os`, `zod`, and `@the_dissidents/tauri-debug`.

## Usage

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

The context type is generic (`Context extends string`) and supplied by the host
application. `CommandBinding` uses the same parameter, so the same engine can be
reused with a different focus/context union.

`keybinding.json` is read and written in `BaseDirectory.AppConfig` by default.
Pass `storage` to override it for tests or non-Tauri hosts.

## Chords

The engine supports multi-step sequences (`Control+K`, `Control+C`, ...).
`chordTimeout` (default 2000 ms) resets a half-entered sequence and calls
`onChordTimeout`.

`KeySequenceRecorder` records a sequence on the input side:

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

## Commands

`UICommand` is intentionally left in the host application for now: it also
deals with Tauri native menus, localized names, and `overlayMenu`. The package
only requires the `BindableCommand` contract, so a host command can implement
it directly.

## `subtle` integration sketch

`subtle` keeps `src/lib/frontend/Keybinding.ts` as a thin facade:

```ts
export class CommandBinding extends GenericCommandBinding<UIFocus> {}
export const KeybindingManager =
  new GenericKeybindingManager<UIFocus, AnyUICommand>({ /* ... */ });
```
