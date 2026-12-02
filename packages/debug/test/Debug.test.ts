import { describe, expect, it, vi } from 'vitest';
import {
    createDebug,
    LogLevel,
    LogLevelFilter,
    type DebugBackend,
    type SourceLocation,
} from '../src/index.js';
import { injectDebugInfo } from '../src/VitePlugins.js';

function fakeBackend() {
    const messages: { level: LogLevel; message: string; location?: string }[] = [];
    const backend: DebugBackend = {
        async log(level, message, location) {
            messages.push({ level, message, location });
        },
        async setFilterLevel() {},
    };
    return { backend, messages };
}

describe('debug', () => {
    it('sends formatted messages to the backend', async () => {
        const { backend, messages } = fakeBackend();
        const debug = createDebug({ backend, filterLevel: LogLevelFilter.Off });

        await debug.info('hello', 42);

        expect(messages).toHaveLength(1);
        expect(messages[0].level).toBe(LogLevel.Info);
        expect(messages[0].message).toContain('hello');
        expect(messages[0].message).toContain('42');
    });

    it('throws with a message and injected location', () => {
        const { backend, messages } = fakeBackend();
        const debug = createDebug({ backend, filterLevel: LogLevelFilter.Off });
        const location: SourceLocation = { file: 'test.ts', line: 12 };

        expect(() => debug.assert(false, 'bad thing', location))
            .toThrow(/bad thing.*test\.ts:12/);

        expect(messages.at(-1)?.level).toBe(LogLevel.Error);
        expect(messages.at(-1)?.location).toBe('test.ts');
    });

    it('reports assertion failures through onError', () => {
        const { backend } = fakeBackend();
        const onError = vi.fn();
        const debug = createDebug({ backend, filterLevel: LogLevelFilter.Off, onError });

        expect(() => debug.assert(false, 'nope', { file: 'x.ts', line: 1 })).toThrow();

        expect(onError).toHaveBeenCalledWith('x.ts', expect.stringContaining('nope'));
    });

    it('logs early returns as info', () => {
        const { backend, messages } = fakeBackend();
        const debug = createDebug({ backend, filterLevel: LogLevelFilter.Off });

        debug.early({ func: 'doThing', file: 'thing.ts', line: 9 });

        expect(messages[0].level).toBe(LogLevel.Info);
        expect(messages[0].message).toContain('<doThing> returned early');
    });

    it('throws from never', () => {
        const { backend } = fakeBackend();
        const debug = createDebug({ backend, filterLevel: LogLevelFilter.Off });

        expect(() => debug.never()).toThrow(/Unreachable code reached/);
    });

    it('injects location after an optional assert message', async () => {
        const withoutMessage = await injectDebugInfo('Debug.assert(x);', 'x.ts');
        expect(withoutMessage).toMatch(/Debug\.assert\(x, undefined, \{/);

        const withMessage = await injectDebugInfo('Debug.assert(x, "msg");', 'x.ts');
        expect(withMessage).toMatch(/Debug\.assert\(x, "msg", \{/);
    });
});
