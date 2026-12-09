/**
 * index.js — minimal lifecycle: capture host ctx for commands, one lazy cleanup.
 * NO timers, NO scheduled tasks, NO network → zero background burden.
 */
import { setHostContext, clearHostContext } from "./lib/host-context.js";
import { createCache } from "./lib/cache.js";

export default class FlightHunterPlugin {
  async onload() {
    setHostContext(this.ctx);
    try {
      createCache(this.ctx).cleanup(); // lazy, millisecond-level, request-driven only
    } catch {
      /* dataDir may not exist yet on first install */
    }
  }
  async onunload() {
    clearHostContext();
  }
}