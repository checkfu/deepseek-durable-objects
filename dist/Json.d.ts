export type Json = null | boolean | number | string | ReadonlyArray<Json> | JsonObject;
export type JsonObject = {
    readonly [key: string]: Json;
};
export declare const isJsonObject: (value: unknown) => value is JsonObject;
export declare const decodeJsonObject: (value: unknown) => JsonObject;
export declare const parseJsonObject: (text: string) => JsonObject | undefined;
