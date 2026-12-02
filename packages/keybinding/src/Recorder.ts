import {
    KeyBinding,
    parseKeyboardEvent,
} from './KeyBinding.js';

export type KeySequenceRecordingResult =
    | { type: 'pending'; sequence: KeyBinding[] }
    | { type: 'committed'; sequence: KeyBinding[] }
    | { type: 'ignored' };

export interface KeySequenceRecorderOptions {
    /**
     * Milliseconds of inactivity after which a sequence is committed.
     * Set to 0 to commit only through `commit()`.
     * @default 1200
     */
    timeout?: number;

    /**
     * Commit immediately once this many keys have been recorded.
     * @default 4
     */
    maxLength?: number;

    /** Override how a `KeyboardEvent` is turned into a `KeyBinding`. */
    parseKey?(event: KeyboardEvent): KeyBinding | null;
    onChange?(sequence: readonly KeyBinding[]): void;
    onCommit?(sequence: KeyBinding[]): void;
}

/**
 * Records key sequences (chords) for the keybinding editor.
 *
 * The manager already *executes* chords. This class is the missing piece on the
 * input side: it accumulates keys until the user pauses, then hands the whole
 * sequence to the caller.
 */
export class KeySequenceRecorder {
    #sequence: KeyBinding[] = [];
    #timer: ReturnType<typeof setTimeout> | undefined;
    #parseKey: (event: KeyboardEvent) => KeyBinding | null;
    #timeout: number;
    #maxLength: number;
    #onChange: ((sequence: readonly KeyBinding[]) => void) | undefined;
    #onCommit: ((sequence: KeyBinding[]) => void) | undefined;

    constructor(options: KeySequenceRecorderOptions = {}) {
        this.#parseKey = options.parseKey ?? parseKeyboardEvent;
        this.#timeout = options.timeout ?? 1200;
        this.#maxLength = Math.max(1, options.maxLength ?? 4);
        this.#onChange = options.onChange;
        this.#onCommit = options.onCommit;
    }

    get sequence(): readonly KeyBinding[] {
        return this.#sequence;
    }

    get pending(): boolean {
        return this.#sequence.length > 0;
    }

    /** @returns true if the event was consumed as a step of the sequence. */
    handleKeyDown(event: KeyboardEvent): KeySequenceRecordingResult {
        const key = this.#parseKey(event);
        if (!key) return { type: 'ignored' };

        this.#sequence.push(key.clone());
        this.#onChange?.(this.#sequence);
        this.#restartTimer();

        if (this.#sequence.length >= this.#maxLength) {
            return this.commit();
        }

        return { type: 'pending', sequence: this.#sequence.map((x) => x.clone()) };
    }

    /** Commit the sequence recorded so far. */
    commit(): KeySequenceRecordingResult {
        this.#clearTimer();
        if (this.#sequence.length === 0) return { type: 'ignored' };

        const sequence = this.#sequence.map((x) => x.clone());
        this.#sequence = [];
        this.#onChange?.(this.#sequence);
        this.#onCommit?.(sequence);
        return { type: 'committed', sequence };
    }

    reset() {
        this.#clearTimer();
        if (this.#sequence.length === 0) return;
        this.#sequence = [];
        this.#onChange?.(this.#sequence);
    }

    dispose() {
        this.#clearTimer();
    }

    #clearTimer() {
        if (this.#timer === undefined) return;
        clearTimeout(this.#timer);
        this.#timer = undefined;
    }

    #restartTimer() {
        this.#clearTimer();
        if (this.#timeout <= 0) return;

        this.#timer = setTimeout(() => {
            this.#timer = undefined;
            this.commit();
        }, this.#timeout);
    }
}
