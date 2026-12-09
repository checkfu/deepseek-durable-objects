/** The subset of a SQLite-backed Durable Object's storage used by one runtime. */
export interface DeepSeekStorage {
    readonly kv: {
        readonly get: <Value>(key: string) => Value | undefined;
        readonly put: <Value>(key: string, value: Value) => void;
    };
    readonly list: <Value>(options: {
        prefix: string;
    }) => Promise<Map<string, Value>>;
    readonly sync: () => Promise<void>;
    readonly transactionSync: <Value>(transaction: () => Value) => Value;
    readonly setAlarm: (time: number) => Promise<void>;
}
type AlarmFreeStorage = Omit<DeepSeekStorage, "setAlarm">;
export declare const scopedDeepSeekStorage: (storage: AlarmFreeStorage, namespace: string, sessionId: string) => AlarmFreeStorage;
export {};
