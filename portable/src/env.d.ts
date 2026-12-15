declare module '*?base64' {
  const base64: string;
  export default base64;
}
declare module '*?raw' {
  const text: string;
  export default text;
}
declare module '*?inline' {
  const dataUri: string;
  export default dataUri;
}
declare module 'pdfjs-dist/build/pdf.worker.min.mjs';
// Filled in by portable/build.mjs when it bundles app/offline-ai.js.
declare module 'sop-ai:worker-source' {
  const source: string;
  export default source;
}
declare module 'sop-ai:wllama-wasm' {
  const gzipBase64: string;
  export default gzipBase64;
}
declare module 'sop-ai:ort-wasm' {
  const gzipBase64: string;
  export default gzipBase64;
}
