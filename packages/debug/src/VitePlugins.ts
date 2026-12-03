import { transformAsync } from '@babel/core';
import { declare } from '@babel/helper-plugin-utils';
import * as t from '@babel/types';
import type { Plugin } from 'vite';
import { getDebugMethod, type DebugInfoPluginOptions, } from './VitePluginsShared.js';

export type { DebugInfoPluginOptions } from './VitePluginsShared.js';

function getFunctionName(path: { getFunctionParent(): any }) {
    const func = path.getFunctionParent();
    if (!func) return '?';

    if ('key' in func.node) {
        if (func.node.key.type === 'PrivateName') return `#${func.node.key.id.name}`;
        if (func.node.key.type === 'Identifier') return func.node.key.name;
    } else if ('id' in func.node) {
        return func.node.id?.name ?? '?';
    }
    return '?';
}

/**
 * Injects `{ file, func, line }` into `Debug.assert` and `Debug.early` calls
 * in a TypeScript/JavaScript source file.
 *
 * This is the framework-agnostic building block; `debugInfoTS` is the Vite
 * adapter around it. Published packages that use `Debug` internally can call
 * this in their own build so source locations survive minification.
 */
export async function injectDebugInfo(
    code: string,
    filename: string,
    options: DebugInfoPluginOptions = {},
): Promise<string> {
    const identifier = options.identifier ?? 'Debug';

    const debugInfoPlugin = declare(() => ({
        name: 'tauri-debug-info',
        visitor: {
            CallExpression(path) {
                const node = path.node;
                const method = getDebugMethod(node.callee, identifier);
                if (!method || !node.loc) return;

                if (method === 'assert') {
                    // `assert(cond)` or `assert(cond, message)`; anything else is left alone.
                    if (node.arguments.length < 1 || node.arguments.length > 2) return;
                    const location = t.objectExpression([
                        t.objectProperty(t.identifier('file'), t.stringLiteral(filename)),
                        t.objectProperty(t.identifier('line'), t.numericLiteral(node.loc.start.line)),
                    ]);
                    if (node.arguments.length === 1) {
                        node.arguments.push(t.identifier('undefined'), location);
                    } else {
                        node.arguments.push(location);
                    }
                }

                if (method === 'early') {
                    if (node.arguments.length !== 0) return;
                    node.arguments.push(t.objectExpression([
                        t.objectProperty(t.identifier('func'), t.stringLiteral(getFunctionName(path))),
                        t.objectProperty(t.identifier('file'), t.stringLiteral(filename)),
                        t.objectProperty(t.identifier('line'), t.numericLiteral(node.loc.start.line)),
                    ]));
                }
            },
        },
    }));

    const result = await transformAsync(code, {
        filename,
        configFile: false,
        babelrc: false,
        parserOpts: { plugins: ['typescript'] },
        plugins: [debugInfoPlugin],
        presets: [],
    });

    return result?.code ?? code;
}

export function debugInfoTS(options: DebugInfoPluginOptions = {}): Plugin {
    return {
        name: 'tauri-debug-info-ts',
        enforce: 'pre',
        async transform(code, id) {
            if (!/\.(ts|mts|tsx|js|mjs)$/.test(id) || id.includes('/node_modules/')) {
                return null;
            }
            const result = await injectDebugInfo(code, id, options);
            if (result === code) return null;
            return { code: result, map: null };
        },
    };
}
