import * as z from 'zod/v4-mini';
import { keyCodeArray, ModifierKeys } from './KeyBinding.js';
import type { KeyCode } from './KeyCodeMap.js';

/**
 * The context list is supplied by the host application, so the package never
 * hard-codes a focus/context union.
 */
export function keybindingSerializationSchema<Context extends string>(
    contexts: readonly Context[],
) {
    if (contexts.length === 0) {
        throw new Error('at least one keybinding context is required');
    }

    const contextEnum = z.enum(contexts as unknown as [Context, ...Context[]]);

    return z.object({
        sequence: z.array(z.object({
            key: z.enum(keyCodeArray as [KeyCode, ...KeyCode[]]),
            modifiers: z.array(z.enum(ModifierKeys)),
        })),
        contexts: z.optional(z.array(contextEnum)),
    });
}

export function keymapSchema<Context extends string>(
    contexts: readonly Context[],
) {
    return z.record(z.string(), z.array(keybindingSerializationSchema(contexts)));
}
