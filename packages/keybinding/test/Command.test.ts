import { describe, expect, it, vi } from 'vitest';
import { Command, CommandBinding } from '../src/index.js';

vi.mock('@the_dissidents/tauri-debug', () => ({
    Debug: {
        trace: vi.fn(),
        debug: vi.fn(),
        early: vi.fn(),
        assert(condition: boolean, message?: string): asserts condition {
            if (!condition) throw new Error(message ?? 'assertion failed');
        },
    },
}));

type Context = 'Table' | 'Timeline';

describe('command base class', () => {
    it('starts and ends a command with its returned state', async () => {
        const onDeactivate = vi.fn();
        const command = new Command<Context, number>([], {
            name: 'answer',
            call: () => 42,
            onDeactivate,
        });

        expect(command.activated).toBe(false);
        expect(await command.start()).toBe(true);
        expect(command.activated).toBe(true);

        await command.end();
        expect(onDeactivate).toHaveBeenCalledWith(42);
        expect(command.activated).toBe(false);
    });

    it('deactivates immediately when there is no onDeactivate handler', async () => {
        const call = vi.fn();
        const command = new Command<Context>([], {
            name: 'simple',
            call,
        });

        expect(await command.start()).toBe(true);
        expect(call).toHaveBeenCalledOnce();
        expect(command.activated).toBe(false);
    });

    it('does not start an inapplicable command', async () => {
        const call = vi.fn();
        const command = new Command<Context>([], {
            name: 'disabled',
            isApplicable: () => false,
            call,
        });

        expect(await command.start()).toBe(false);
        expect(call).not.toHaveBeenCalled();
        expect(command.activated).toBe(false);
    });

    it('does not start an already active command', async () => {
        const call = vi.fn();
        const command = new Command<Context>([], {
            name: 'active',
            call,
            onDeactivate: () => {},
        });

        await command.start();
        expect(await command.start()).toBe(false);
        expect(call).toHaveBeenCalledOnce();
    });

    it('runs call() to completion', async () => {
        const onDeactivate = vi.fn();
        const command = new Command<Context, string>([], {
            name: 'dialog',
            call: () => 'closed',
            onDeactivate,
        });

        await command.call();
        expect(onDeactivate).toHaveBeenCalledWith('closed');
        expect(command.activated).toBe(false);
    });

    it('treats a null result as a cancellation', async () => {
        const onDeactivate = vi.fn();
        const command = new Command<Context, string>([], {
            name: 'cancelled',
            call: () => null,
            onDeactivate,
        });

        expect(await command.start()).toBe(false);
        expect(command.activated).toBe(false);
        expect(onDeactivate).not.toHaveBeenCalled();
    });

    it('keeps falsy non-null results as active state', async () => {
        const onDeactivate = vi.fn();
        const command = new Command<Context, number>([], {
            name: 'zero',
            call: () => 0,
            onDeactivate,
        });

        expect(await command.start()).toBe(true);
        await command.end();
        expect(onDeactivate).toHaveBeenCalledWith(0);
    });

    it('clones bindings into defaultBindings', () => {
        const binding = CommandBinding.from<Context>(['Enter'], ['Table']);
        const command = new Command<Context>([binding], {
            name: 'bound',
            call: () => {},
        });

        expect(command.defaultBindings).toHaveLength(1);
        expect(command.defaultBindings[0]).not.toBe(binding);
        expect(command.defaultBindings[0].contexts).not.toBe(binding.contexts);
    });

    it('prefers a binding matching the supplied context for the accelerator', () => {
        const command = new Command<Context>([
            CommandBinding.from<Context>(['Enter'], ['Table']),
            CommandBinding.from<Context>(['Space'], ['Timeline']),
        ], {
            name: 'accelerated',
            call: () => {},
        });

        expect(command.getDisplayAccel('Timeline')).toBe('Space');
        expect(command.getDisplayAccel('Table')).toBe('Enter');
        expect(command.getDisplayAccel()).toBe('Enter');
        expect(command.getDisplayAccel('Other' as Context)).toBeNull();
    });

    it('wraps its options with a linked command and a new name', () => {
        const command = new Command<Context>([], {
            name: 'original',
            call: () => {},
        });

        const wrapped = command.wrap(() => 'alias');
        expect(wrapped.name).toBeInstanceOf(Function);
        expect(wrapped.linkedCommand).toBe(command);
    });
});
