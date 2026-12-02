import { type } from '@tauri-apps/plugin-os';

/** Returns false instead of throwing when running outside a Tauri webview. */
export function isMacOS(): boolean {
    try {
        return type() === 'macos';
    } catch {
        return false;
    }
}

export function primaryModifier(): 'Meta' | 'Control' {
    return isMacOS() ? 'Meta' : 'Control';
}
