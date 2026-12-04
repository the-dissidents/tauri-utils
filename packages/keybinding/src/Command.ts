import { Debug } from '@the_dissidents/tauri-debug';
import type { CommandBinding, KeyBinding } from './KeyBinding.js';

export type CommandOptions<TState> = {
    name: string | (() => string);
    isApplicable?: () => boolean;
    onDeactivate?: (state: TState) => void | Promise<void>;

    /** Return null when the command is cancelled by user action (e.g. a dialog) */
    call: () => (TState | null) | Promise<TState | null>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyCommand = Command<any, any>;

function unwrap<T>(value: T | (() => T)): T {
    // @ts-expect-error -- T should not be a function type
    return typeof value === 'function' ? value() : value;
}

const activated = new Map<AnyCommand, KeyBinding | null>();

/**
 * Base class for commands bound to a `KeybindingManager`.
 *
 * The class owns the cross-cutting command lifecycle: applicability, activation
 * state, bindings, and the `call`/`start`/`end` flow.
 */
export class Command<Context extends string = string, TState = void> {
    static get activeCommands(): ReadonlyMap<AnyCommand, KeyBinding | null> {
        return activated;
    }

    public readonly defaultBindings: readonly CommandBinding<Context>[];

    protected state: { value: TState } | undefined;

    get activated() {
        return activated.has(this as AnyCommand);
    }

    constructor(
        public bindings: CommandBinding<Context>[],
        protected readonly options: CommandOptions<TState>,
    ) {
        this.defaultBindings = bindings.map((x) => x.clone());
    }

    get name() {
        return unwrap(this.options.name);
    }

    get isApplicable() {
        return this.options.isApplicable?.() ?? true;
    }

    /**
     * Returns the display accelerator for `context`.
     *
     * Only single-key bindings are shown. When no context is supplied, an
     * unrestricted binding is preferred, falling back to the first binding.
     */
    getDisplayAccel(context?: Context): string | null {
        const candidates = this.bindings.filter((x) => x.sequence.length === 1);
        const binding = context === undefined
            ? candidates.find((x) => !x.contexts) ?? candidates[0]
            : candidates.find((x) => !x.contexts || x.contexts.has(context));
        return binding?.sequence[0].toString() ?? null;
    }

    async call(): Promise<void> {
        if (await this.start() && this.activated)
            await this.end();
    }

    async #runCommand(item: CommandOptions<TState>): Promise<boolean> {
        if (!this.isApplicable) {
            Debug.early();
            return false;
        }

        const state = await item.call();
        if (state !== null) {
            this.state = { value: state };
            return true;
        }
        return false;
    }

    /**
     * Starts the command. Returns false when the command is already running or
     * is not applicable, or when the command is cancelled.
     */
    async start(key: KeyBinding | null = null): Promise<boolean> {
        if (this.activated) return false;
        if (!this.isApplicable) return false;

        await Debug.trace('executing command', this.name);
        activated.set(this as AnyCommand, key);

        let called = false;
        try {
            called = await this.#runCommand(this.options);
        } finally {
            // Without an onDeactivate handler there is nothing to wait for, so
            // clear activation immediately. This reduces the chance of leaving
            // a command marked as active, e.g. when the key is released after
            // the window has already lost focus.
            if (!called || !this.options.onDeactivate)
                activated.delete(this as AnyCommand);
        }
        return called;
    }

    async end(): Promise<void> {
        Debug.assert(this.activated);
        if (this.state === undefined) {
            // The command was cancelled before it ran
            activated.delete(this as AnyCommand);
            return;
        }

        if (this.options.onDeactivate) {
            await Debug.debug('executing onDeactivate', this.name);
            await this.options.onDeactivate(this.state.value);
        }
        activated.delete(this as AnyCommand);
    }
}
