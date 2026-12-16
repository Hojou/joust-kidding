/// <reference types="vite/client" />

// PROTOTYPE (#17): build-time switches for the browser test hook and the e2e server port.
// Read them with dot access: Vite replaces `import.meta.env.X` at build time, but not
// `import.meta.env['X']`, which keeps the whole env object and the hook in the bundle.
interface ImportMetaEnv {
  readonly VITE_TEST_HOOK?: string;
  readonly VITE_WS_PORT?: string;
}
