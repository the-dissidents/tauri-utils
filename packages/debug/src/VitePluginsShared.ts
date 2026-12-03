export interface DebugInfoPluginOptions {
    /**
     * Identifier that is matched against `Debug.assert(...)` / `Debug.early(...)`.
     * @default 'Debug'
     */
    identifier?: string;
}

export function getDebugMethod(callee: any, identifier: string): string | null {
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
