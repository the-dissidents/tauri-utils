import { Debug, type DebugApi } from '@the_dissidents/tauri-debug';
import {
    CommandBinding,
    KeyBinding,
    fromDOM,
    makeKeyTree,
    parseKeyboardEvent,
    type KeymapSerialization,
    type KeyTreeNode,
    type ModifierKey,
} from './KeyBinding.js';
import { isMacOS } from './Platform.js';
import { keymapSchema } from './Schema.js';
import {
    tauriKeybindingStorage,
    type KeybindingStorage,
} from './Storage.js';

/** The minimal surface the keybinding engine needs from a command. */
export interface BindableCommand<Context extends string> {
    readonly name: string;
    bindings: CommandBinding<Context>[];
    readonly isApplicable: boolean;
    start(key: KeyBinding | null): boolean | Promise<boolean>;
    end(): void | Promise<void>;
}

export interface KeybindingOptions<
    Context extends string,
    Command extends BindableCommand<Context>,
> {
    /** All available contexts, used to validate the persisted config. */
    contexts: readonly Context[];

    getContext(): Context;
    /** Return true while a modal or other input grab is active. */
    isDisabled?(): boolean;
    getActiveCommands(): ReadonlyMap<Command, KeyBinding | null>;
    startCommand(command: Command, key: KeyBinding): void | Promise<void>;
    endCommand(command: Command): void | Promise<void>;

    onChordNotFound?(sequence: KeyBinding[]): void;
    onChordWaiting?(sequence: KeyBinding[]): void;
    onChordTimeout?(sequence: KeyBinding[]): void;
    /**
     * Milliseconds to wait for the next step of a chord before resetting.
     * Set to 0 to wait indefinitely. Defaults to 2000.
     */
    chordTimeout?: number;

    storage?: KeybindingStorage;
    fileName?: string;
    log?: Pick<DebugApi, 'assert' | 'early' | 'never' | 'info' | 'debug'>;
}

export type AcceptKeyDownResult<
    Context extends string,
    Command extends BindableCommand<Context>,
> = {
    type: 'notFound';
    sequence: KeyBinding[];
} | {
    type: 'activate';
    key: KeyBinding;
    command: Command;
} | {
    type: 'waitNext';
    currentSequence: KeyBinding[];
} | {
    type: 'incomplete' | 'disabled';
};

export type AcceptKeyUpResult<
    Context extends string,
    Command extends BindableCommand<Context>,
> = {
    type: 'deactivate';
    commands: Command[];
} | {
    type: 'notFound';
};

type KeyTreeNodeOf<Context extends string, Command extends BindableCommand<Context>> =
    KeyTreeNode<Context, Command>;

export class KeybindingManager<
    Context extends string,
    Command extends BindableCommand<Context>,
> {
    #options: KeybindingOptions<Context, Command>;
    #commands = new Map<string, Command>();
    #tree = makeKeyTree<Context, Command>();
    #currentSequence: KeyBinding[] = [];
    #currentNode: KeyTreeNodeOf<Context, Command> | undefined;
    #chordTimer: ReturnType<typeof setTimeout> | undefined;
    #hotkeyWasPressed = false;
    #initialized = false;
    #attached:
        | {
                target: EventTarget;
                keydown: (event: Event) => void;
                keyup: (event: Event) => void;
                beforeinput: (event: Event) => void;
            }
        | undefined;

    constructor(options: KeybindingOptions<Context, Command>) {
        if (options.contexts.length === 0) {
            throw new Error('at least one keybinding context is required');
        }
        this.#options = options;
    }

    get commands(): ReadonlyMap<string, Command> {
        return this.#commands;
    }

    get log(): Pick<DebugApi, 'assert' | 'early' | 'never' | 'info' | 'debug'> {
        return this.#options.log ?? Debug;
    }

    register(commands: Record<string, Command>) {
        for (const [name, command] of Object.entries(commands)) {
            this.#commands.set(name, command);
        }
        if (this.#initialized) this.update();
    }

    async init() {
        if (this.#initialized) return this.log.early();
        this.#initialized = true;
        await this.read();
        this.update();
        if (typeof document !== 'undefined') this.attach(document);
    }

    async read() {
        const text = await this.#storage().read();
        if (text === null) {
            await this.log.info('no keybinding config found');
            return;
        }

        let object: unknown;
        try {
            object = JSON.parse(text);
        } catch (error) {
            await this.log.info('invalid keybinding config:', error);
            return;
        }

        const result = keymapSchema(this.#options.contexts).safeParse(object);
        if (!result.success) {
            await this.log.info('invalid keybinding config:', result.error);
            return;
        }

        const data = result.data as KeymapSerialization<Context>;
        for (const [name, entries] of Object.entries(data)) {
            const command = this.#commands.get(name);
            if (!command) continue;
            command.bindings = entries.map((entry) => new CommandBinding(
                entry.sequence.map((step) => new KeyBinding(step.key, new Set(step.modifiers))),
                entry.contexts ? new Set(entry.contexts) : undefined,
            ));
        }
        await this.log.debug('read keybinding config');
    }

    async save() {
        if (!this.#initialized) {
            throw new Error('keybinding manager is not initialized');
        }

        const serializable: KeymapSerialization<Context> = {};
        for (const [name, command] of this.#commands) {
            serializable[name] = command.bindings.map((binding) => binding.toSerializable());
        }

        await this.#storage().write(JSON.stringify(serializable, null, 2));
        await this.log.info('saved keybinding');
    }

    parseKey(event: KeyboardEvent): KeyBinding | null {
        return parseKeyboardEvent(event);
    }

    processKeydown(event: KeyboardEvent): AcceptKeyDownResult<Context, Command> {
        if (this.#options.isDisabled?.()) {
            this.#resetChord();
            return { type: 'disabled' };
        }

        const key = this.parseKey(event);
        if (!key) return { type: 'incomplete' };

        this.#clearChordTimer();
        this.#currentSequence.push(key);

        const map = this.#currentNode?.children ?? this.#tree;
        const sequence = [...this.#currentSequence];
        const node = map.get(key);

        if (node) {
            const context = this.#options.getContext();
            const match = node.values.find(
                (entry) => !entry.contexts || entry.contexts.has(context),
            );

            if (match && match.command.isApplicable) {
                this.#resetChord();
                return { type: 'activate', key, command: match.command };
            }

            if (
                node.children.size > 0
                && (!node.allContexts || node.allContexts.has(context))
            ) {
                // Keep the prefix so the next key is looked up below this node.
                this.#currentNode = node;
                this.#armChordTimer(sequence);
                return { type: 'waitNext', currentSequence: sequence };
            }
        }

        this.#resetChord();
        return { type: 'notFound', sequence };
    }

    processKeyUp(event: KeyboardEvent): AcceptKeyUpResult<Context, Command> {
        const code = fromDOM(event.code);
        const commands: Command[] = [];

        for (const [command, key] of this.#options.getActiveCommands()) {
            if (!key) continue;
            if (key.key === code || key.modifiers.has(event.key as ModifierKey)) {
                commands.push(command);
            }
        }

        if (commands.length > 0) return { type: 'deactivate', commands };
        return { type: 'notFound' };
    }

    update() {
        this.#resetChord();

        const registerBinding = (binding: CommandBinding<Context>, command: Command) => {
            let current = this.#tree;
            let node: KeyTreeNodeOf<Context, Command> | undefined;

            for (const step of binding.sequence) {
                node = current.get(step);
                if (!node) {
                    node = {
                        children: makeKeyTree<Context, Command>(),
                        allContexts: new Set(),
                        values: [],
                    };
                    current.set(step, node);
                }

                if (!binding.contexts) {
                    node.allContexts = undefined;
                } else if (node.allContexts) {
                    binding.contexts.forEach((context) => node!.allContexts!.add(context));
                }
                current = node.children;
            }

            if (node === undefined) {
                throw new Error('a keybinding must contain at least one key');
            }
            node.values.push({ contexts: binding.contexts, command });
        };

        this.#tree = makeKeyTree<Context, Command>();
        for (const command of this.#commands.values()) {
            for (const binding of command.bindings) {
                registerBinding(binding, command);
            }
        }
    }

    findConflict(
        binding: CommandBinding<Context>,
        command: Command,
    ): [Command, Context[]][] {
        const conflicts: [Command, Context[]][] = [];
        let current = this.#tree;
        let node: KeyTreeNodeOf<Context, Command> | undefined;

        for (const step of binding.sequence) {
            node = current.get(step);
            if (!node) break;

            for (const other of node.values) {
                const any = !other.contexts && !binding.contexts;
                const overlap = any ? []
                    : !other.contexts ? [...binding.contexts!]
                    : !binding.contexts ? [...other.contexts]
                    : [...other.contexts].filter((context) => binding.contexts!.has(context));

                if ((any || overlap.length > 0) && other.command !== command) {
                    conflicts.push([other.command, overlap]);
                }
            }

            current = node.children;
        }

        return conflicts;
    }

    attach(target: EventTarget) {
        this.detach();

        const keydown = (event: Event) => {
            void this.#handleKeydown(event as KeyboardEvent);
        };
        const keyup = (event: Event) => {
            this.#handleKeyup(event as KeyboardEvent);
        };
        const beforeinput = (event: Event) => {
            this.#handleBeforeInput(event as InputEvent);
        };

        target.addEventListener('keydown', keydown);
        target.addEventListener('keyup', keyup);
        target.addEventListener('beforeinput', beforeinput);

        this.#attached = { target, keydown, keyup, beforeinput };
    }

    detach() {
        this.#resetChord();
        if (!this.#attached) return;
        const { target, keydown, keyup, beforeinput } = this.#attached;
        target.removeEventListener('keydown', keydown);
        target.removeEventListener('keyup', keyup);
        target.removeEventListener('beforeinput', beforeinput);
        this.#attached = undefined;
    }

    async #handleKeydown(event: KeyboardEvent) {
        const result = this.processKeydown(event);
        this.#hotkeyWasPressed = false;

        switch (result.type) {
            case 'incomplete':
            case 'disabled':
                break;
            case 'notFound':
                if (result.sequence.length > 1) {
                    this.#options.onChordNotFound?.(result.sequence);
                }
                break;
            case 'activate':
                event.preventDefault();
                this.#hotkeyWasPressed = true;
                await this.#options.startCommand(result.command, result.key);
                break;
            case 'waitNext':
                event.preventDefault();
                this.#hotkeyWasPressed = true;
                this.#options.onChordWaiting?.(result.currentSequence);
                break;
            default:
                this.log.never(result);
        }
    }

    #handleKeyup(event: KeyboardEvent) {
        const result = this.processKeyUp(event);
        this.#hotkeyWasPressed = false;

        switch (result.type) {
            case 'deactivate':
                void Promise.all(result.commands.map((command) =>
                    this.#options.endCommand(command)));
                break;
            case 'notFound':
                break;
            default:
                this.log.never(result);
        }
    }

    #handleBeforeInput(event: InputEvent) {
        // Handle a very specific case:
        // ... the user pressed Option+Space
        // ... with a Chinese IME enabled
        // ... on Safari/macOS
        // ... and this is a hotkey.
        if (
            event.inputType === 'insertText'
            && event.data === '\u3000'
            && isMacOS()
            && (this.#currentNode?.children ?? this.#tree)
                .get(new KeyBinding('Space', new Set(['Alt']))) !== undefined
        ) {
            this.#hotkeyWasPressed = true;
        }

        if (this.#hotkeyWasPressed && event.inputType === 'insertText') {
            event.preventDefault();
            this.#hotkeyWasPressed = false;
        }
    }

    #storage() {
        return this.#options.storage
            ?? tauriKeybindingStorage(this.#options.fileName);
    }

    #clearChordTimer() {
        if (this.#chordTimer === undefined) return;
        clearTimeout(this.#chordTimer);
        this.#chordTimer = undefined;
    }

    #resetChord() {
        this.#currentSequence = [];
        this.#currentNode = undefined;
        this.#clearChordTimer();
    }

    #armChordTimer(sequence: KeyBinding[]) {
        const timeout = this.#options.chordTimeout ?? 2000;
        if (timeout <= 0) return;

        this.#chordTimer = setTimeout(() => {
            this.#chordTimer = undefined;
            this.#currentSequence = [];
            this.#currentNode = undefined;
            this.#options.onChordTimeout?.(sequence);
        }, timeout);
    }
}
