import { transformAsync } from '@babel/core';
import { declare } from '@babel/helper-plugin-utils';
import * as t from '@babel/types';
import { walk } from 'zimmerframe';
import MagicString from 'magic-string';
import * as svelte from 'svelte/compiler';
import type { Plugin } from 'vite';

export interface DebugInfoPluginOptions {
    /**
     * Identifier that is matched against `Debug.assert(...)` / `Debug.early(...)`.
     * @default 'Debug'
     */
    identifier?: string;
}

function getDebugMethod(callee: any, identifier: string): string | null {
    if (
        callee?.type !== 'MemberExpression'
        || callee.object?.type !== 'Identifier'
        || callee.object.name !== identifier
        || callee.property?.type !== 'Identifier'
    ) {
        return null;
    }
    return callee.property.name as string;
}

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

function svelteLocation(
    filename: string,
    line: number,
    func?: string,
) {
    return `{ func: ${JSON.stringify(func ?? '?')}, file: ${JSON.stringify(filename)}, line: ${line} }`;
}

/**
 * Injects source locations into `Debug.assert` / `Debug.early` calls in a
 * Svelte component. Intended to run before `vite-plugin-svelte`.
 */
export function injectDebugInfoSvelte(
    code: string,
    filename: string,
    options: DebugInfoPluginOptions = {},
): { code: string; map: ReturnType<MagicString['generateMap']> } {
    const identifier = options.identifier ?? 'Debug';
    const ast = svelte.parse(code, { filename, modern: true });
    const ms = new MagicString(code, { filename });

    function walkNode(node: svelte.AST.SvelteNode) {
        walk(node, { funcNames: [] as string[] }, {
            _(_node, { state, next }) {
                next({ ...state });
            },
            FunctionDeclaration(node, { state, next }) {
                const name = node.id?.name ?? '?';
                state.funcNames.push(name);
                next({ ...state });
                state.funcNames.pop();
            },
            CallExpression(node, { state }) {
                const method = getDebugMethod(node.callee, identifier);
                if (!method || !node.loc) return;

                const pos = (node as unknown as svelte.AST.BaseNode).end;
                if (pos === undefined) return;

                if (method === 'assert') {
                    if (node.arguments.length < 1 || node.arguments.length > 2) return;
                    const location = `{ file: ${JSON.stringify(filename)}, line: ${node.loc.start.line} }`;
                    ms.appendRight(
                        pos - 1,
                        node.arguments.length === 1 ? `, undefined, ${location}` : `, ${location}`,
                    );
                }

                if (method === 'early') {
                    if (node.arguments.length !== 0) return;
                    ms.appendRight(
                        pos - 1,
                        svelteLocation(filename, node.loc.start.line, state.funcNames.at(-1)),
                    );
                }
            },
        });
    }

    if (ast.instance) walkNode(ast.instance.content);
    if (ast.module) walkNode(ast.module.content);
    walkNode(ast.fragment);

    return { code: ms.toString(), map: ms.generateMap() };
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

export function debugInfoSvelte(options: DebugInfoPluginOptions = {}): Plugin {
    return {
        name: 'tauri-debug-info-svelte',
        enforce: 'pre',
        transform(code, id) {
            if (!/\.svelte$/.test(id)) return null;
            return injectDebugInfoSvelte(code, id, options);
        },
    };
}
