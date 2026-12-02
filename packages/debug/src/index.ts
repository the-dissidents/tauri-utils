import inspect from 'object-inspect';
import { invoke } from '@tauri-apps/api/core';
import * as log from '@tauri-apps/plugin-log';

/**
 * Tauri's log plugin does not export this enum, so it is recreated here.
 * The values match the Rust side of `tauri-plugin-log`.
 */
export enum LogLevel {
    Trace = 1,
    Debug = 2,
    Info = 3,
    Warn = 4,
    Error = 5,
}

/**
 * Console-side filter. Note that the numeric order is intentionally the
 * opposite of `LogLevel`: a larger value means more verbose.
 */
export enum LogLevelFilter {
    Off = 0,
    Error = 1,
    Warn = 2,
    Info = 3,
    Debug = 4,
    Trace = 5,
}

export type SourceLocation = {
    file?: string;
    func?: string;
    line?: number;
};

export interface DebugBackend {
    log(level: LogLevel, message: string, location?: string): Promise<void>;
    setFilterLevel?(level: LogLevelFilter): Promise<void>;
    attachNativeLogger?(
        callback: (entry: { level: LogLevel; message: string }) => void,
    ): Promise<void>;
}

export interface DebugOptions {
    backend?: DebugBackend;
    filterLevel?: LogLevelFilter;
    redirectNative?: boolean;
    formatData?: (data: readonly unknown[]) => string;
    formatPrelude?: (level: string, location?: SourceLocation) => string;
    installGlobalHandlers?: boolean;
    onError?: (origin: string, message: string) => void;
}

export interface DebugApi {
    filterLevel: LogLevelFilter;
    redirectNative: boolean;
    onError: (origin: string, message: string) => void;

    init(): Promise<void>;
    setPersistentFilterLevel(level: LogLevelFilter): Promise<void>;

    trace(...data: unknown[]): Promise<void>;
    debug(...data: unknown[]): Promise<void>;
    info(...data: unknown[]): Promise<void>;
    warn(...data: unknown[]): Promise<void>;
    error(...data: unknown[]): Promise<void>;
    forwardError(error: unknown): Promise<void>;

    assert(cond: boolean, message?: string, location?: SourceLocation): asserts cond;
    early(location?: SourceLocation): void;
    never(value?: never): never;
}

/** Maps `LogLevelFilter` to the numeric `LogLevel` used by the Rust plugin. */
const FilterToLevel = [0, 5, 4, 3, 2, 1];

function pad(value: number, length = 2) {
    return value.toString().padStart(length, '0');
}

export function defaultFormatPrelude(level: string, location?: SourceLocation) {
    const now = new Date();
    const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const time = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}`;
    const where = location?.file ? `:${location.file}` : '';
    return `${date}@${time}[${level}][webview${where}] `;
}

export function defaultFormatData(data: readonly unknown[]) {
    if (data.length === 0) return '';
    const [first, ...rest] = data;
    if (typeof first === 'string') {
        return [first, ...rest.map((x) => inspect(x))].join(' ');
    }
    return data.map((x) => inspect(x)).join(' ');
}

export function tauriLogBackend(options: {
    /** Rust command used to change the persistent log filter level. */
    setFilterCommand?: string;
} = {}): DebugBackend {
    return {
        async log(level, message, location) {
            await invoke('plugin:log|log', {
                level,
                message,
                location,
                file: undefined,
                line: undefined,
                key_values: undefined,
            });
        },
        async setFilterLevel(level) {
            await invoke(options.setFilterCommand ?? 'set_log_filter_level', { u: level });
        },
        async attachNativeLogger(callback) {
            await log.attachLogger(({ level, message }) => {
                callback({ level: level as LogLevel, message });
            });
        },
    };
}

export class DebugImpl implements DebugApi {
    filterLevel: LogLevelFilter;
    redirectNative: boolean;
    onError: (origin: string, message: string) => void;

    #backend: DebugBackend;
    #formatData: (data: readonly unknown[]) => string;
    #formatPrelude: (level: string, location?: SourceLocation) => string;
    #installGlobalHandlers: boolean;
    #initialized = false;
    #hasStacktrace = new WeakSet<Error>();

    constructor(options: DebugOptions = {}) {
        this.filterLevel = options.filterLevel ?? LogLevelFilter.Debug;
        this.redirectNative = options.redirectNative ?? true;
        this.onError = options.onError ?? (() => {});
        this.#backend = options.backend ?? tauriLogBackend();
        this.#formatData = options.formatData ?? defaultFormatData;
        this.#formatPrelude = options.formatPrelude ?? defaultFormatPrelude;
        this.#installGlobalHandlers = options.installGlobalHandlers ?? true;
    }

    /** Replace the configuration of this instance in place. */
    configure(options: DebugOptions) {
        if (options.backend) this.#backend = options.backend;
        if (options.filterLevel !== undefined) this.filterLevel = options.filterLevel;
        if (options.redirectNative !== undefined) this.redirectNative = options.redirectNative;
        if (options.formatData) this.#formatData = options.formatData;
        if (options.formatPrelude) this.#formatPrelude = options.formatPrelude;
        if (options.installGlobalHandlers !== undefined) {
            this.#installGlobalHandlers = options.installGlobalHandlers;
        }
        if (options.onError) this.onError = options.onError;
    }

    async init() {
        if (this.#initialized) return;
        this.#initialized = true;

        await this.#backend.attachNativeLogger?.(({ level, message }) => {
            // Do not echo messages that originated in this webview; they are already
            // printed by the methods below.
            if (
                message.includes('][webview') ||
                level < FilterToLevel[this.filterLevel] ||
                !this.redirectNative
            ) {
                return;
            }

            switch (level) {
                case LogLevel.Trace:
                case LogLevel.Debug:
                    console.debug(message);
                    break;
                case LogLevel.Info:
                    console.info(message);
                    break;
                case LogLevel.Warn:
                    console.warn(message);
                    break;
                case LogLevel.Error: {
                    console.error(message);
                    const match = /^([\d-@:.]+)\[(.*?)\]\[(.*?)\](.*)$/.exec(message);
                    this.onError(match?.[3] ?? '?', match?.[4] ?? message);
                    break;
                }
            }
        });

        if (this.#installGlobalHandlers && typeof window !== 'undefined') {
            window.addEventListener('error', (event) => {
                if (this.#hasStacktrace.has(event.error)) return true;
                // Demote ResizeObserver errors: https://github.com/the-dissidents/subtle/issues/123
                if (event.message.startsWith('ResizeObserver loop completed with')) {
                    void this.warn('ResizeObserver loop completed with undelivered notifications');
                    return true;
                }
                void this.error(
                    `Unhandled error: ${event.message} [${event.filename}:${event.lineno},${event.colno}]`,
                    event.error,
                );
                return true;
            });
            window.addEventListener('unhandledrejection', (event) => {
                if (this.#hasStacktrace.has(event.reason as Error)) return;
                const reason = event.reason instanceof Error && event.reason.stack
                    ? event.reason.stack
                    : event.reason;
                void this.error('Unhandled rejection', reason);
            });
        }
    }

    async setPersistentFilterLevel(level: LogLevelFilter) {
        await this.#backend.setFilterLevel?.(level);
    }

    async trace(...data: unknown[]) {
        if (this.filterLevel >= LogLevelFilter.Trace) {
            console.log(this.#formatPrelude('TRACE'), ...data);
        }
        await this.#backend.log(LogLevel.Trace, this.#formatData(data));
    }

    async debug(...data: unknown[]) {
        if (this.filterLevel >= LogLevelFilter.Debug) {
            console.debug(this.#formatPrelude('DEBUG'), ...data);
        }
        await this.#backend.log(LogLevel.Debug, this.#formatData(data));
    }

    async info(...data: unknown[]) {
        if (this.filterLevel >= LogLevelFilter.Info) {
            console.info(this.#formatPrelude('INFO'), ...data);
        }
        await this.#backend.log(LogLevel.Info, this.#formatData(data));
    }

    async warn(...data: unknown[]) {
        if (this.filterLevel >= LogLevelFilter.Warn) {
            console.warn(this.#formatPrelude('WARN'), ...data);
        }
        await this.#backend.log(LogLevel.Warn, this.#formatData(data));
    }

    async error(...data: unknown[]) {
        if (this.filterLevel >= LogLevelFilter.Error) {
            console.error(this.#formatPrelude('ERROR'), ...data);
        }
        const formatted = this.#formatData(data);
        this.onError('webview', formatted);
        await this.#backend.log(LogLevel.Error, formatted);
    }

    async forwardError(error: unknown) {
        if (error instanceof Error) {
            if (this.filterLevel >= LogLevelFilter.Error) {
                console.error(this.#formatPrelude('ERROR'), error);
            }
            await this.#backend.log(LogLevel.Error, this.#formatData([error]));
        } else {
            await this.error(error);
        }
    }

    assert(cond: boolean, message?: string, location?: SourceLocation): asserts cond {
        if (cond) return;
        const where = location?.line
            ? ` at ${location.file ?? '?'}:${location.line}`
            : ' (no location info)';
        const text = `assertion failed${message ? `: ${message}` : ''}${where}`;

        if (this.filterLevel >= LogLevelFilter.Error) {
            console.error(this.#formatPrelude('ERROR', location), text);
        }
        this.onError(location?.file ?? '?', text);
        void this.#backend.log(LogLevel.Error, text, location?.file);

        const error = new Error(text);
        this.#hasStacktrace.add(error);
        throw error;
    }

    early(location?: SourceLocation) {
        const func = location?.func ?? 'unknown';
        const where = location?.line
            ? ` at ${location.file ?? '?'}:${location.line}`
            : ' (no location info)';
        void this.#backend.log(LogLevel.Info, `<${func}> returned early${where}`, location?.file);
    }

    never(value?: never): never {
        const message = `Unreachable code reached (never=${String(value)})`;
        void this.error(message);
        const error = new Error(message);
        this.#hasStacktrace.add(error);
        throw error;
    }
}

export function createDebug(options: DebugOptions = {}) {
    return new DebugImpl(options);
}

/** Shared instance, preconfigured with the Tauri log backend. */
export const Debug = createDebug({ backend: tauriLogBackend() });

/** Replace the configuration of the shared `Debug` instance in place. */
export function configureDebug(options: DebugOptions) {
    Debug.configure(options);
}
