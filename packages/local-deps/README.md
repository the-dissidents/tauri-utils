# `@the_dissidents/local-deps`

A minimal CLI that toggles local package overrides in a pnpm project.

## Install

```sh
pnpm add -D @the_dissidents/local-deps
```

## Config

Add `local-deps.config.json` to the consuming project:

```json
{
  "packages": {
    "@the_dissidents/tauri-debug": "../tauri-utils/packages/debug",
    "@the_dissidents/tauri-keybinding": "../tauri-utils/packages/keybinding"
  }
}
```

Paths are relative to the project root.

## Usage

```sh
pnpm local-deps on    # add file: overrides and install
pnpm local-deps off   # restore the previous overrides and lockfile, then install
```

`on` reads the project's current overrides with `pnpm config`, adds a `file:`
override for each configured package, saves them with `pnpm config set`, and
runs `pnpm install`. Existing overrides are preserved. `off` restores the
overrides and `pnpm-lock.yaml` snapshot, then runs `pnpm install` again.

The snapshot is stored in `node_modules/.local-deps/state.json`. If it is
missing, `off` still removes the configured overrides before installing.

Overrides use pnpm's `file:` protocol, so the installed local packages are
copied/hard-linked into `node_modules` rather than symlinked. The local
repositories still need their own `pnpm install` and build/watch process, and
you may need to run `pnpm local-deps on` again to pick up a rebuilt package.
