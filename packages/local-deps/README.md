# `@the_dissidents/local-deps`

A minimal CLI that toggles local package links in a pnpm project.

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
pnpm local-deps on    # pnpm link the listed package directories
pnpm local-deps off   # remove the links and restore from the lockfile
```

`on` snapshots `package.json`, `pnpm-lock.yaml`, and `pnpm-workspace.yaml` and
restores them after `pnpm link`, because pnpm 12 otherwise writes `link:`
entries into them. Normal installs in projects that do not run this command are
unaffected.

The local repositories still need their own `pnpm install` and build/watch
process; this helper only toggles the links.
