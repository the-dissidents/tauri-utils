import { afterEach, describe, expect, it, vi } from 'vitest';
import { KeySequenceRecorder } from '../src/index.js';

function key(code: string, mods: string[] = [], keyName = code) {
    return {
        code,
        key: keyName,
        getModifierState: (name: string) => mods.includes(name),
    } as unknown as KeyboardEvent;
}

describe('key sequence recorder', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('commits a single key after the timeout', () => {
        vi.useFakeTimers();
        const onCommit = vi.fn();
        const recorder = new KeySequenceRecorder({ timeout: 500, onCommit });

        expect(recorder.handleKeyDown(key('Enter', [], 'Enter')).type)
            .toBe('pending');
        vi.advanceTimersByTime(500);

        expect(onCommit).toHaveBeenCalledTimes(1);
        expect(onCommit.mock.calls[0][0]).toHaveLength(1);
        expect(recorder.pending).toBe(false);
    });

    it('records a chord and commits the whole sequence', () => {
        vi.useFakeTimers();
        const onCommit = vi.fn();
        const recorder = new KeySequenceRecorder({ timeout: 500, onCommit });

        recorder.handleKeyDown(key('KeyK', ['Control'], 'k'));
        vi.advanceTimersByTime(100);
        recorder.handleKeyDown(key('KeyC', ['Control'], 'c'));
        vi.advanceTimersByTime(500);

        expect(onCommit).toHaveBeenCalledTimes(1);
        const sequence = onCommit.mock.calls[0][0];
        expect(sequence).toHaveLength(2);
        expect(sequence[0].key).toBe('K');
        expect(sequence[1].key).toBe('C');
    });

    it('commits immediately at maxLength', () => {
        const onCommit = vi.fn();
        const recorder = new KeySequenceRecorder({ maxLength: 2, onCommit });

        expect(recorder.handleKeyDown(key('Control', ['Control'], 'Control')).type)
            .toBe('ignored');
        expect(recorder.handleKeyDown(key('KeyK', ['Control'], 'k')).type)
            .toBe('pending');

        const result = recorder.handleKeyDown(key('KeyC', ['Control'], 'c'));
        expect(result.type).toBe('committed');
        expect(onCommit).toHaveBeenCalledTimes(1);
    });

    it('can be reset or explicitly committed', () => {
        const onCommit = vi.fn();
        const recorder = new KeySequenceRecorder({ timeout: 0, onCommit });

        recorder.handleKeyDown(key('KeyK', [], 'k'));
        expect(recorder.pending).toBe(true);

        recorder.reset();
        expect(recorder.pending).toBe(false);
        expect(recorder.commit().type).toBe('ignored');

        recorder.handleKeyDown(key('KeyC', [], 'c'));
        expect(recorder.commit().type).toBe('committed');
        expect(onCommit).toHaveBeenCalledTimes(1);
    });
});
