import { writeFileSync } from "node:fs";
import { systemPrompt } from "@wat/library/prompt";

const out = new URL("../server/prompt.generated.json", import.meta.url);
const system = systemPrompt();
writeFileSync(out, JSON.stringify({ system }));
console.log(`prompt.generated.json: ${system.length} chars`);
