/** Add to the Worker bundler's input plugins to use the published SDK on workerd. */
export declare const deepSeekWorkerdBuild: {
    name: string;
    resolveId: {
        order: "pre";
        handler(source: string, importer?: string): string | undefined;
    };
    transform(code: string, id: string): string | undefined;
};
