#!/usr/bin/env node

/**
 * Toggle local packages in a pnpm project.
 *
 * local-deps on
 * local-deps off
 *
 * Reads `local-deps.config.json`:
 * {
 *   "packages": {
 *     "@scope/foo": "../some-repo/packages/foo",
 *     "@scope/bar": "../some-repo/packages/bar"
 *   }
 * }
 *
 * `on` adds `file:` overrides to the project config for each package and runs
 * `pnpm install`. `off` restores the overrides and lockfile snapshots taken by
 * `on`, then runs `pnpm install` again.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

const ROOT = process.cwd();
const CONFIG_PATH = join(ROOT, 'local-deps.config.json');
const LOCKFILE_PATH = join(ROOT, 'pnpm-lock.yaml');
const STATE_PATH = join(ROOT, 'node_modules', '.local-deps', 'state.json');
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

type Overrides = Record<string, string>;

type Config = {
    packages: Record<string, string>;
};

type State = {
    overrides: Overrides | null;
    lockfile: string | null;
};

function runPnpm(args: string[]) {
    const result = spawnSync(pnpm, args, {
        cwd: ROOT,
        stdio: 'inherit',
        shell: process.platform === 'win32',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error(`pnpm ${args.join(' ')} failed`);
    }
}

function pnpmOutput(args: string[]) {
    const result = spawnSync(pnpm, args, {
        cwd: ROOT,
        encoding: 'utf8',
        shell: process.platform === 'win32',
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        throw new Error(`pnpm ${args.join(' ')} failed`);
    }
    return result.stdout.trim();
}

function config(): Config {
    if (!existsSync(CONFIG_PATH)) throw new Error(`missing ${CONFIG_PATH}`);
    return JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) as Config;
}

function readState(): State | undefined {
    if (!existsSync(STATE_PATH)) return undefined;
    return JSON.parse(readFileSync(STATE_PATH, 'utf8')) as State;
}

function writeState(state: State) {
    mkdirSync(dirname(STATE_PATH), { recursive: true });
    writeFileSync(STATE_PATH, `${JSON.stringify(state, undefined, 2)}\n`);
}

function readOverrides(): Overrides | null {
    const output = pnpmOutput([
        'config',
        'get',
        '--location',
        'project',
        'overrides',
        '--json',
    ]);
    if (!output || output === 'null') return null;
    return JSON.parse(output) as Overrides;
}

function writeOverrides(overrides: Overrides | null) {
    if (overrides === null || Object.keys(overrides).length === 0) {
        runPnpm(['config', 'delete', '--location', 'project', 'overrides', '-y']);
        return;
    }
    runPnpm([
        'config',
        'set',
        '--location',
        'project',
        '--json',
        'overrides',
        JSON.stringify(overrides),
        '-y',
    ]);
}

function fileSpecifier(directory: string) {
    const absolute = resolve(ROOT, directory);
    if (!existsSync(absolute)) {
        throw new Error(`local package directory not found: ${absolute}`);
    }
    const path = relative(ROOT, absolute).split(sep).join('/') || '.';
    return `file:${path}`;
}

function on() {
    const current = readOverrides();
    const state = readState() ?? {
        overrides: current,
        lockfile: existsSync(LOCKFILE_PATH) ? readFileSync(LOCKFILE_PATH, 'utf8') : null,
    };

    const overrides = Object.fromEntries(
        Object.entries(config().packages).map(([name, directory]) => [
            name,
            fileSpecifier(directory),
        ]),
    );

    writeState(state);
    writeOverrides({ ...current, ...overrides });
    runPnpm(['install']);
}

function off() {
    const state = readState();

    if (state) {
        writeOverrides(state.overrides);
        if (state.lockfile === null) rmSync(LOCKFILE_PATH, { force: true });
        else writeFileSync(LOCKFILE_PATH, state.lockfile);
        rmSync(STATE_PATH, { force: true });
    } else {
        const current = readOverrides() ?? {};
        for (const name of Object.keys(config().packages)) delete current[name];
        writeOverrides(current);
    }

    runPnpm(['install']);
}

const command = process.argv[2];

switch (command) {
    case 'on':
        on();
        break;
    case 'off':
        off();
        break;
    default:
        console.error('usage: local-deps <on|off>');
        process.exitCode = 1;
}
