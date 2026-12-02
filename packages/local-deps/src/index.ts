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
 * pnpm 12 writes link entries into package.json / pnpm-workspace.yaml when
 * linking. Those files are restored afterwards so the project keeps using its
 * normal registry-based configuration.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = process.cwd();
const CONFIG_PATH = join(ROOT, 'local-deps.config.json');
const GUARDED_FILES = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'];
const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

type Config = {
    packages: Record<string, string>;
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

function config(): Config {
    if (!existsSync(CONFIG_PATH)) throw new Error(`missing ${CONFIG_PATH}`);
    return JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) as Config;
}

function link() {
    const files = GUARDED_FILES.map((file) => join(ROOT, file));
    const snapshot = files.map((file) => existsSync(file) ? readFileSync(file) : undefined);

    try {
        const dirs = Object.values(config().packages).map((dir) => resolve(ROOT, dir));
        runPnpm(['link', '-y', ...dirs]);
    } finally {
        files.forEach((file, i) => {
            const content = snapshot[i];
            if (content === undefined) rmSync(file, { force: true });
            else writeFileSync(file, content);
        });
    }
}

function unlink() {
    for (const name of Object.keys(config().packages)) {
        rmSync(join(ROOT, 'node_modules', name), {
            recursive: true,
            force: true,
        });
    }
    runPnpm(['install', '--frozen-lockfile']);
}

const command = process.argv[2];

switch (command) {
    case 'on':
        link();
        break;
    case 'off':
        unlink();
        break;
    default:
        console.error('usage: local-deps <on|off>');
        process.exitCode = 1;
}
