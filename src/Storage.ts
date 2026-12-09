/** The subset of a SQLite-backed Durable Object's storage used by one runtime. */
export interface DeepSeekStorage {
	readonly kv: {
		readonly get: <Value>(key: string) => Value | undefined
		readonly put: <Value>(key: string, value: Value) => void
	}
	readonly list: <Value>(options: { prefix: string }) => Promise<Map<string, Value>>
	readonly sync: () => Promise<void>
	readonly transactionSync: <Value>(transaction: () => Value) => Value
	readonly setAlarm: (time: number) => Promise<void>
}

type AlarmFreeStorage = Omit<DeepSeekStorage, "setAlarm">

export const scopedDeepSeekStorage = (
	storage: AlarmFreeStorage,
	namespace: string,
	sessionId: string,
): AlarmFreeStorage => {
	const prefix = `dsh-scoped:${JSON.stringify([namespace, sessionId])}:`
	return {
		kv: {
			get: (key) => storage.kv.get(prefix + key),
			put: (key, value) => storage.kv.put(prefix + key, value),
		},
		list: async <Value>(options: { prefix: string }) =>
			new Map(
				Array.from(
					await storage.list<Value>({ prefix: prefix + options.prefix }),
					([key, value]) => [key.slice(prefix.length), value],
				),
			),
		sync: () => storage.sync(),
		transactionSync: (transaction) => storage.transactionSync(transaction),
	}
}
