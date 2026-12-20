// copies a shot's probe times (work/preview/<name>.json) into shots/timing.json
const fs = require("fs"), name = process.argv[2];
const t = JSON.parse(fs.readFileSync("shots/timing.json", "utf8"));
const p = JSON.parse(fs.readFileSync(`work/preview/${name}.json`, "utf8")).probes;
t[name] = p; fs.writeFileSync("shots/timing.json", JSON.stringify(t, null, 1)); console.log(name, p);
