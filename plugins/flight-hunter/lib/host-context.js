/** Host plugin context captured by index.js onload (commands lack dataDir in their ctx). */
let hostCtx = null;
export function setHostContext(ctx) {
  hostCtx = ctx;
}
export function clearHostContext() {
  hostCtx = null;
}
export function getHostContext() {
  return hostCtx;
}