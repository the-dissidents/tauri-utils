# `@the_dissidents/tauri-keybinding`

Context-aware keybindings for Tauri apps: chord matching, conflict detection,
persisted keymaps, and a command base class.

## Install

```sh
pnpm add @the_dissidents/tauri-keybinding
```

Peer dependencies: `@tauri-apps/api`, `@tauri-apps/plugin-fs`,
`@tauri-apps/plugin-os`, `zod`, and `@the_dissidents/tauri-debug`.

## Usage

```ts
import {
  Command,
  CommandBinding,
  KeybindingManager,
} from '@the_dissidents/tauri-keybinding';

type UIFocus = 'Table' | 'Timeline' | 'Other';

export class AppCommand extends Command<UIFocus> {
  constructor(
    name: string,
    bindings: CommandBinding<UIFocus>[],
  ) {
    super(bindings, { name, call: async () => { /* ... */ } });
  }
}

export const KeybindingManager =
  new KeybindingManager<UIFocus, AppCommand>({
    contexts: ['Table', 'Timeline', 'Other'],
    getContext: () => /* the app's current focus */ 'Table',
    onChordNotFound: (sequence) => console.info('not found', sequence),
    onChordWaiting: (sequence) => console.info('waiting for', sequence),
  });

KeybindingManager.register({ play: new AppCommand('play', [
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

`Command` is the base class for host commands. It owns the command lifecycle:
bindings, applicability, activation tracking, and the `call`/`start`/`end` flow
(including state passed to `onDeactivate`). The keybinding manager reads the
active commands from the base class directly and calls `start`/`end` for you.

```ts
import { Command, CommandBinding } from '@the_dissidents/tauri-keybinding';

const play = new Command<UIFocus, void>([
  CommandBinding.from<UIFocus>(['Space'], ['Table', 'Timeline']),
], {
  name: 'Play',
  isApplicable: () => true,
  call: async () => { /* ... */ },
});

await play.call();
```

Return `null` from `call()` to cancel the command. Any other result (including
falsy values such as `0` or `undefined`) becomes the state passed to
`onDeactivate` when the command ends.

`getDisplayAccel(context)` returns the accelerator of the first matching
single-key binding. `wrap(name)` creates an option set that links back to an
existing command so it can reuse that command's accelerator.

## `subtle` integration sketch

`subtle` keeps `src/lib/frontend/Keybinding.ts` as a thin facade:

```ts
export class CommandBinding extends GenericCommandBinding<UIFocus> {}
export class UICommand<TState = void>
  extends GenericCommand<UIFocus, TState> {}
export const KeybindingManager =
  new GenericKeybindingManager<UIFocus, AnyUICommand>({ /* ... */ });
```
