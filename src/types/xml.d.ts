// XML files are bundled as plain text (raw-loader in rsbuild.config.ts).
declare module '*.xml' {
    const content: string;
    export default content;
}
