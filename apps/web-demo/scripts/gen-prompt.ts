import { writeFileSync } from "node:fs";
import { watLibrary } from "@wat/library";
import { systemPrompt } from "@wat/library/prompt";

const out = new URL("../server/prompt.generated.json", import.meta.url);
const system = systemPrompt();
// The library's JSON schema too: the live route checks every screen with the same guard the panel uses.
writeFileSync(out, JSON.stringify({ system, schema: watLibrary.toJSONSchema() }));
console.log(`prompt.generated.json: ${system.length} chars`);
