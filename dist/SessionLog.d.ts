import type { Context } from "@deepseek-ai/cordis";
import { SessionPersistence } from "@deepseek-ai/dsh-session-persistence";
import type { DeepSeekStorage } from "./Storage.ts";
export declare const durableSessionLog: (storage: DeepSeekStorage) => new (ctx: Context) => SessionPersistence;
