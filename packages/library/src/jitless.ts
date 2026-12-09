// Import first. zod probes `new Function("")` to decide whether to compile validators, and the
// panel's Content-Security-Policy (no eval) blocks that probe. Interpreted validation is plenty.
import { config } from "zod/v4";
config({ jitless: true });
