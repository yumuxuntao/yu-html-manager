/// <reference types="vite/client" />

declare module 'mammoth/mammoth.browser.min.js' {
  export interface MammothHtmlResult {
    value: string;
    messages?: Array<{ type: string; message: string }>;
  }

  export interface MammothBrowserModule {
    convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<MammothHtmlResult>;
    extractRawText?(input: { arrayBuffer: ArrayBuffer }): Promise<MammothHtmlResult>;
  }

  const mammoth: MammothBrowserModule;
  export default mammoth;
  export function convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<MammothHtmlResult>;
}

