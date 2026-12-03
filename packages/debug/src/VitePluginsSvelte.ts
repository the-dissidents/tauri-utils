import MagicString from 'magic-string';
import * as svelte from 'svelte/compiler';
import type { Plugin } from 'vite';
import { walk } from 'zimmerframe';
import { getDebugMethod, type DebugInfoPluginOptions, } from './VitePluginsShared.js';

export type { DebugInfoPluginOptions } from './VitePluginsShared.js';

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
