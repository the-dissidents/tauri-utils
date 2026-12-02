import * as fs from '@tauri-apps/plugin-fs';
import { appConfigDir } from '@tauri-apps/api/path';

export interface KeybindingStorage {
    read(): Promise<string | null>;
    write(text: string): Promise<void>;
}

/**
 * Default storage: `keybinding.json` in the app config directory.
 * Hosts can pass their own `KeybindingStorage` instead.
 */
export function tauriKeybindingStorage(
    fileName = 'keybinding.json',
    baseDir: fs.BaseDirectory = fs.BaseDirectory.AppConfig,
): KeybindingStorage {
    return {
        async read() {
            if (!await fs.exists(fileName, { baseDir })) return null;
            return await fs.readTextFile(fileName, { baseDir });
        },
        async write(text) {
            // `writeTextFile` does not create the parent directory.
            const dir = await appConfigDir();
            if (!await fs.exists(dir)) {
                await fs.mkdir(dir, { recursive: true });
            }
            await fs.writeTextFile(fileName, text, { baseDir });
        },
    };
}
