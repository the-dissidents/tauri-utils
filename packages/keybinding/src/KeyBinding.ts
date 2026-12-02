import { Debug } from '@the_dissidents/tauri-debug';
import { HashMap } from './HashMap.js';
import { KeyCodeMap, type KeyCode } from './KeyCodeMap.js';
import { primaryModifier } from './Platform.js';

export const ModifierKeys = [
    'CapsLock',
    'Control',
    'Alt',
    'Shift',
    'Meta',
] as const;

export type ModifierKey = (typeof ModifierKeys)[number];

export type KeybindingSerialization<Context extends string> = {
    sequence: {
        key: KeyCode;
        modifiers: ModifierKey[];
    }[];
    contexts?: Context[];
};

export type KeymapSerialization<Context extends string> =
    Record<string, KeybindingSerialization<Context>[]>;

const keyCodeSet = new Set<string>(Object.values(KeyCodeMap));
const keyCodeArray = [...keyCodeSet] as KeyCode[];

export function isKeyCode(code: string): code is KeyCode {
    return keyCodeSet.has(code);
}

export { keyCodeArray };

/** Converts a DOM key code (`KeyboardEvent.code`) into a Tauri key code. */
export function fromDOM(code: string): KeyCode | null {
    if (code in KeyCodeMap) return KeyCodeMap[code as keyof typeof KeyCodeMap];
    return null;
}

/** Parses a keyboard event into a `KeyBinding`, or null for modifier-only keys. */
export function parseKeyboardEvent(event: KeyboardEvent): KeyBinding | null {
    if (ModifierKeys.includes(event.key as ModifierKey)) return null;
    const key = fromDOM(event.code);
    if (!key) return null;
    return new KeyBinding(
        key,
        new Set(ModifierKeys.filter((name) => event.getModifierState(name))),
    );
}

export class KeyBinding {
    constructor(
        /** Key code, as used by Tauri menus. */
        public key: KeyCode,
        /** Modifiers, as used by `getModifierState`. */
        public modifiers: Set<ModifierKey>,
    ) {}

    clone() {
        return new KeyBinding(this.key, new Set(this.modifiers));
    }

    toString(): string {
        return [
            ...ModifierKeys.filter((x) => this.modifiers.has(x)),
            this.key[0].toUpperCase() + this.key.slice(1),
        ].join('+')
            .replace('Meta', 'Cmd')
            .replace(' ', 'Space');
    }
}

export class CommandBinding<Context extends string = string> {
    constructor(
        public sequence: KeyBinding[],
        public contexts?: Set<Context>,
    ) {}

    static from<Context extends string>(
        exprs: string[],
        ctxs?: Context[],
        options: { primaryModifier?: 'Meta' | 'Control' } = {},
    ) {
        const primary = options.primaryModifier ?? primaryModifier();
        const sequence = exprs.map((expr) => {
            expr = expr.replace('CmdOrCtrl', primary);

            const split = expr.split('+');
            Debug.assert(split.length >= 1);
            const key = split.pop()!;
            Debug.assert(isKeyCode(key), `unknown key code: ${key}`);

            const modifiers = new Set<ModifierKey>();
            for (const mod of split) {
                Debug.assert(
                    ModifierKeys.includes(mod as ModifierKey),
                    `unknown modifier: ${mod}`,
                );
                modifiers.add(mod as ModifierKey);
            }
            return new KeyBinding(key, modifiers);
        });

        return new CommandBinding(
            sequence,
            ctxs?.length ? new Set(ctxs) : undefined,
        );
    }

    clone() {
        return new CommandBinding(
            this.sequence.map((x) => x.clone()),
            this.contexts ? new Set(this.contexts) : undefined,
        );
    }

    toSerializable(): KeybindingSerialization<Context> {
        return {
            sequence: this.sequence.map((x) => ({
                key: x.key,
                modifiers: [...x.modifiers].toSorted(),
            })),
            contexts: this.contexts ? [...this.contexts].toSorted() : undefined,
        };
    }
}

export type KeyTree<Context extends string, Command = unknown> =
    HashMap<KeyBinding, KeyTreeNode<Context, Command>>;

export type KeyTreeNode<Context extends string, Command = unknown> = {
    children: KeyTree<Context, Command>;
    allContexts: Set<Context> | undefined;
    values: {
        contexts?: Set<Context>;
        command: Command;
    }[];
};

export function makeKeyTree<Context extends string, Command = unknown>(): KeyTree<Context, Command> {
    const Tree = HashMap.build<KeyBinding>(
        (x) => `${[...x.modifiers].sort().join('-')}-${x.key.toUpperCase()}`,
    );
    return new Tree<KeyTreeNode<Context, Command>>();
}
