import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    CommandBinding,
    KeySequenceRecorder,
    KeybindingManager,
    type BindableCommand,
    type KeyBinding,
    type KeybindingStorage,
} from '../src/index.js';

type Context = 'Table' | 'Timeline' | 'Other';
const contexts: Context[] = ['Table', 'Timeline', 'Other'];

class TestCommand implements BindableCommand<Context> {
    started = 0;
    ended = 0;

    constructor(
        public name: string,
        public bindings: CommandBinding<Context>[],
        public applicable = true,
    ) {}

    get isApplicable() {
        return this.applicable;
    }

    start() {
        this.started++;
        return true;
    }

    end() {
        this.ended++;
    }
}

const silentLog = {
    assert(cond: boolean, message?: string): asserts cond {
        if (!cond) throw new Error(message ?? 'assertion failed');
    },
    early() {},
    never(value?: never): never {
        throw new Error(`unreachable: ${String(value)}`);
    },
    async info() {},
    async debug() {},
};

function makeManager(options: {
    context?: Context;
    commands?: Record<string, TestCommand>;
    storage?: KeybindingStorage;
    chordTimeout?: number;
    onChordTimeout?(sequence: KeyBinding[]): void;
} = {}) {
    const active = new Map<TestCommand, KeyBinding | null>();
    const manager = new KeybindingManager<Context, TestCommand>({
        contexts,
        getContext: () => options.context ?? 'Table',
        getActiveCommands: () => active,
        startCommand: (command, key) => {
            active.set(command, key);
            void command.start();
        },
        endCommand: (command) => {
            active.delete(command);
            command.end();
        },
        storage: options.storage ?? {
            async read() { return null; },
            async write() {},
        },
        log: silentLog,
        chordTimeout: options.chordTimeout,
        onChordTimeout: options.onChordTimeout,
    });

    manager.register(options.commands ?? {});
    return { manager, active };
}

function key(code: string, mods: string[] = [], keyName = code) {
    return {
        code,
        key: keyName,
        getModifierState: (name: string) => mods.includes(name),
    } as unknown as KeyboardEvent;
}

describe('keybinding engine', () => {
    it('activates a command in a matching context', () => {
        const command = new TestCommand('table-enter', [
            CommandBinding.from<Context>(['Enter'], ['Table']),
        ]);
        const { manager } = makeManager({ commands: { tableEnter: command } });
        manager.update();

        const result = manager.processKeydown(key('Enter', [], 'Enter'));

        expect(result.type).toBe('activate');
        if (result.type === 'activate') expect(result.command).toBe(command);
    });

    it('ignores a command in a non-matching context', () => {
        const command = new TestCommand('timeline-enter', [
            CommandBinding.from<Context>(['Enter'], ['Timeline']),
        ]);
        const { manager } = makeManager({ commands: { timelineEnter: command } });
        manager.update();

        const result = manager.processKeydown(key('Enter', [], 'Enter'));

        expect(result.type).toBe('notFound');
    });

    it('waits for the next step of a chord', () => {
        const command = new TestCommand('chord', [
            CommandBinding.from<Context>(['Control+K', 'Control+C'], undefined, {
                primaryModifier: 'Control',
            }),
        ]);
        const { manager } = makeManager({ commands: { chord: command } });
        manager.update();

        expect(manager.processKeydown(key('KeyK', ['Control'], 'k')).type)
            .toBe('waitNext');
        expect(manager.processKeydown(key('KeyC', ['Control'], 'c')).type)
            .toBe('activate');
    });

    it('does not activate a command that is not applicable', () => {
        const command = new TestCommand('disabled', [
            CommandBinding.from<Context>(['Enter'], ['Table']),
        ], false);
        const { manager } = makeManager({ commands: { disabled: command } });
        manager.update();

        expect(manager.processKeydown(key('Enter', [], 'Enter')).type)
            .toBe('notFound');
    });

    it('keeps chord state across more than two steps', () => {
        const command = new TestCommand('long-chord', [
            CommandBinding.from<Context>(
                ['Control+K', 'Control+C', 'Control+X'],
                undefined,
                { primaryModifier: 'Control' },
            ),
        ]);
        const { manager } = makeManager({ commands: { longChord: command } });
        manager.update();

        expect(manager.processKeydown(key('KeyK', ['Control'], 'k')).type)
            .toBe('waitNext');
        expect(manager.processKeydown(key('KeyC', ['Control'], 'c')).type)
            .toBe('waitNext');
        expect(manager.processKeydown(key('KeyX', ['Control'], 'x')).type)
            .toBe('activate');
    });

    it('resets the prefix when the next key does not match', () => {
        const command = new TestCommand('chord', [
            CommandBinding.from<Context>(['Control+K', 'Control+C'], undefined, {
                primaryModifier: 'Control',
            }),
        ]);
        const { manager } = makeManager({ commands: { chord: command } });
        manager.update();

        expect(manager.processKeydown(key('KeyK', ['Control'], 'k')).type)
            .toBe('waitNext');
        expect(manager.processKeydown(key('KeyZ', [], 'z')).type)
            .toBe('notFound');
        // The prefix must not linger.
        expect(manager.processKeydown(key('KeyC', ['Control'], 'c')).type)
            .toBe('notFound');
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('resets a pending chord after the timeout', () => {
        vi.useFakeTimers();
        const onChordTimeout = vi.fn();
        const command = new TestCommand('chord', [
            CommandBinding.from<Context>(['Control+K', 'Control+C'], undefined, {
                primaryModifier: 'Control',
            }),
        ]);
        const { manager } = makeManager({
            commands: { chord: command },
            chordTimeout: 1000,
            onChordTimeout,
        });
        manager.update();

        expect(manager.processKeydown(key('KeyK', ['Control'], 'k')).type)
            .toBe('waitNext');

        vi.advanceTimersByTime(1000);
        expect(onChordTimeout).toHaveBeenCalledTimes(1);

        expect(manager.processKeydown(key('KeyC', ['Control'], 'c')).type)
            .toBe('notFound');
    });

    it('reports conflicts between overlapping contexts', () => {
        const a = new TestCommand('a', [
            CommandBinding.from<Context>(['Enter'], ['Table', 'Timeline']),
        ]);
        const b = new TestCommand('b', [
            CommandBinding.from<Context>(['Enter'], ['Table']),
        ]);
        const { manager } = makeManager({ commands: { a, b } });
        manager.update();

        const conflicts = manager.findConflict(
            CommandBinding.from<Context>(['Enter'], ['Table']),
            b,
        );

        expect(conflicts).toHaveLength(1);
        expect(conflicts[0][0]).toBe(a);
        expect(conflicts[0][1]).toEqual(['Table']);
    });

    it('round-trips through storage', async () => {
        let stored: string | null = null;
        const storage: KeybindingStorage = {
            async read() { return stored; },
            async write(text) { stored = text; },
        };

        const command = new TestCommand('table-enter', [
            CommandBinding.from<Context>(['Enter'], ['Table']),
        ]);
        const first = makeManager({ commands: { tableEnter: command }, storage });
        await first.manager.init();
        await first.manager.save();

        const secondCommand = new TestCommand('table-enter', []);
        const second = makeManager({ commands: { tableEnter: secondCommand }, storage });
        await second.manager.init();

        expect(secondCommand.bindings).toHaveLength(1);
        expect(secondCommand.bindings[0].contexts?.has('Table')).toBe(true);
    });
});
