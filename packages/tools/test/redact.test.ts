import { describe, expect, it } from "vitest";
import { looksSecretFile, redact, redactCommand, redactDeep } from "../src/redact.ts";

const r = (s: string) => redact(s).text;

describe("redact: env-like lines", () => {
  it("keeps keys and strips secret values", () => {
    expect(r("API_TOKEN=abc123def456")).toBe("API_TOKEN=[redacted:env]");
    expect(r("export DATABASE_PASSWORD='s3cr3t value'")).toBe("export DATABASE_PASSWORD=[redacted:env]");
    expect(r("  SESSION_SECRET=keyboard-cat")).toBe("  SESSION_SECRET=[redacted:env]");
    expect(r("declare -x NPM_TOKEN=\"abcdef\"")).toBe("declare -x NPM_TOKEN=[redacted:env]");
  });

  it("keeps clearly non-secret values", () => {
    for (const line of ["PORT=3000", "NODE_ENV=development", "NODE_ENV=production", "HOST=localhost", "DEBUG=true", "CI=false", "RETRIES=5", "EMPTY=", 'LOG_LEVEL="info"']) {
      expect(r(line)).toBe(line);
    }
  });

  it("redacts when unsure", () => {
    expect(r("PATH=/usr/local/bin:/usr/bin")).toBe("PATH=[redacted:env]");
    expect(r("BUILD_ID=8f3a9c1")).toBe("BUILD_ID=[redacted:env]");
    expect(r("PORT=30000000")).toBe("PORT=[redacted:env]");
    expect(r("HOSTNAME=db1.internal.example.com")).toBe("HOSTNAME=[redacted:env]");
  });

  it("a secret-looking key is redacted even when the value is a plain word", () => {
    expect(r("DB_PASSWORD=hunter")).toBe("DB_PASSWORD=[redacted:env]");
    expect(r("SECRET_KEY=production")).toBe("SECRET_KEY=[redacted:env]");
    expect(r("API_KEY=12345")).toBe("API_KEY=12345"); // ≤ 6 digits cannot be a credential
  });

  it("handles multi-line .env content and counts", () => {
    const res = redact("PORT=3000\nSTRIPE_SECRET=whatever-long-value\nOTHER_THING=zzz999\n");
    expect(res.text).toBe("PORT=3000\nSTRIPE_SECRET=[redacted:env]\nOTHER_THING=[redacted:env]\n");
    expect(res.counts.env).toBe(2);
  });

  it("KEY: value only when the key looks secret", () => {
    expect(r("password: hunter2")).toBe("password: [redacted:secret]");
    expect(r("  api_key: abcd-efgh")).toBe("  api_key: [redacted:secret]");
    expect(r('  "clientSecret": "abc123",')).toBe('  "clientSecret": [redacted:secret],');
    expect(r("name: my-app")).toBe("name: my-app");
    expect(r("version: 1.2.3")).toBe("version: 1.2.3");
    expect(r("status: listening on port 3000")).toBe("status: listening on port 3000");
  });

  it("inline assignments of secret keys", () => {
    expect(r("GET /cb?token=abcdef123456&page=2 200")).toBe("GET /cb?token=[redacted:secret]&page=2 200");
    expect(r("$ STRIPE_KEY=abc123 npm start")).toBe("$ STRIPE_KEY=[redacted:secret] npm start");
    expect(r("aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")).not.toContain("wJalrXUtnFEMI");
  });

  it("a [list] or (group) value goes whole: nothing of it is left behind", () => {
    expect(r("curl -d api_key=[abc123def] x")).toBe("curl -d api_key=[redacted:secret] x");
    expect(r("curl -d password=[hunter 22] x")).toBe("curl -d password=[redacted:secret] x");
    expect(r("x token=(abc 123) y")).toBe("x token=[redacted:secret] y");
    expect(r('{"apiKey": ["sk-abc", "def"]}')).toBe('{"apiKey": [redacted:secret]}');
    expect(r("KEY=[value]")).toBe("KEY=[redacted:env]");
  });

  it("command-line flags with secret names, = or a space", () => {
    expect(r("mysql --password=hunter22 -u root")).toBe("mysql --password=[redacted:secret] -u root");
    expect(r("run --api-key=abc123def now")).toBe("run --api-key=[redacted:secret] now");
    expect(r("deploy --token abc123def456")).toBe("deploy --token [redacted:secret]");
    expect(r('x --auth-token "two words" y')).toBe("x --auth-token [redacted:secret] y");
    expect(r("mysql -u root -pS3cret mydb")).toBe("mysql -u root -p[redacted:secret] mydb");
    expect(r("docker login -p s3cretPass99 reg.io")).toBe("docker login -p [redacted:secret] reg.io");
    expect(r("sshpass -p hunter22 ssh host")).toBe("sshpass -p [redacted:secret] ssh host");
    expect(r("redis-cli -a s3cretpass ping")).toBe("redis-cli -a [redacted:secret] ping");
    expect(r("npm config set //registry.npmjs.org/:_authToken npm_abc123def")).toBe("npm config set //registry.npmjs.org/:_authToken [redacted:secret]");
    expect(r("aws configure set aws_secret_access_key wJalrXUt")).toBe("aws configure set aws_secret_access_key [redacted:secret]");
    // not secrets: references, where a key is, which kind, its name, a limit, a port, prose about
    // the flag, a usage line's placeholders, the shell's own < and |
    for (const line of [
      "deploy --token $TOKEN", "ssh --key-file ~/.ssh/id_ed25519 host", "npm ERR! --auth-type=legacy", "serve -p3000", "docker run -p 3000:3000 img",
      "ERROR: --token is required", "vite --port 5173 --host", "gh repo create x --private --source .", "aws secretsmanager get-secret-value --secret-id prod/db",
      "llm --max-tokens 1000000 --model x", "Usage: tool [--token TOKEN] [--api-key KEY]", "  --api-key string   API key to use", "gh auth login --with-token < token.txt",
      "docker login --password-stdin -u me", "git config set user.name Sam",
    ]) {
      expect(r(line)).toBe(line);
    }
  });

  it("leaves references to secrets alone", () => {
    for (const line of ["const apiKey = process.env.API_KEY", "API_KEY=$OTHER_KEY", "TOKEN=${GITHUB_TOKEN}", "API_KEY=<your-key-here>"]) {
      expect(r(line)).toBe(line);
    }
  });

  it("preserves CRLF line endings", () => {
    expect(r("A_TOKEN=abc123xyz\r\nPORT=3000\r\n")).toBe("A_TOKEN=[redacted:env]\r\nPORT=3000\r\n");
  });
});

describe("redact: token shapes", () => {
  const cases: Array<[string, string, string]> = [
    ["github classic", "ghp_abcdefghijklmnopqrstuvwxyz0123456789", "github-token"],
    ["github oauth", "gho_abcdefghijklmnopqrstuvwxyz0123456789", "github-token"],
    ["github server", "ghs_abcdefghijklmnopqrstuvwxyz0123456789", "github-token"],
    ["github fine-grained", "github_pat_11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz0123456789ABCDEFGHIJ", "github-token"],
    ["aws access key", "AKIAIOSFODNN7EXAMPLE", "aws-access-key"],
    ["gcp api key", "AIzaSyA1234567890abcdefghijklmnopqrstuv", "gcp-api-key"],
    ["stripe live", "sk_live_" + "4eC39HqLyjWDarjtT1zdp7dc", "stripe-key"],
    ["stripe test", "sk_test_" + "4eC39HqLyjWDarjtT1zdp7dc", "stripe-key"],
    ["stripe restricted", "rk_live_" + "4eC39HqLyjWDarjtT1zdp7dc", "stripe-key"],
    ["stripe publishable live", "pk_live_" + "4eC39HqLyjWDarjtT1zdp7dc", "stripe-key"],
    ["openai", "sk-proj-abcdefghijklmnopqrstuvwxyz012345", "api-key"],
    ["openai legacy", "sk-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKL", "api-key"],
    ["anthropic", "sk-ant-api03-abcdefghijklmnopqrstuvwxyz-0123456789", "anthropic-key"],
    ["slack bot", "xoxb-" + "123456789012-1234567890123-abcdefghijklmnopqrstuvwx", "slack-token"],
    ["slack user", "xoxp-" + "123456789012-abcdefghijkl", "slack-token"],
    ["jwt", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U", "jwt"],
  ];
  for (const [name, token, kind] of cases) {
    it(name, () => {
      const res = redact(`error: request failed using ${token} (401)`);
      expect(res.text).toBe(`error: request failed using [redacted:${kind}] (401)`);
      expect(res.counts[kind]).toBe(1);
    });
  }

  it("specific kinds survive on env lines", () => {
    expect(r("GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789")).toBe("GITHUB_TOKEN=[redacted:github-token]");
    expect(r("AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE")).toBe("AWS_ACCESS_KEY_ID=[redacted:aws-access-key]");
  });

  it("bearer and basic auth headers", () => {
    expect(r("Authorization: Bearer abc.def.ghi12345678")).toBe("Authorization: Bearer [redacted:bearer]");
    expect(r("curl -H 'authorization: bearer 0a1b2c3d4e5f6a7b8c9d' x")).toBe("curl -H 'authorization: bearer [redacted:bearer]' x");
    expect(r("Authorization: Basic dXNlcjpwYXNzd29yZDEyMw==")).toBe("Authorization: Basic [redacted:basic-auth]");
  });

  it("AWS secret keys next to their name", () => {
    const out = r("aws configure set aws_secret_access_key wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY");
    expect(out).not.toContain("wJalrXUtnFEMI");
    expect(out).toContain("[redacted:aws-secret-key]");
  });

  it("private key blocks, even unterminated", () => {
    const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA7\nabc/def+ghi=\n-----END RSA PRIVATE KEY-----";
    expect(r(`before\n${pem}\nafter`)).toBe("before\n[redacted:private-key]\nafter");
    expect(r("x\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXk")).toBe("x\n[redacted:private-key]");
  });

  it("URLs with credentials keep scheme and host", () => {
    expect(r("postgres://admin:hunter2@db.example.com:5432/app")).toBe("postgres://[redacted:url-credentials]@db.example.com:5432/app");
    expect(r("git clone https://me:ghx_tok@github.com/a/b.git")).toBe("git clone https://[redacted:url-credentials]@github.com/a/b.git");
    expect(r("DATABASE_URL=redis://:p4ss@localhost:6379/0")).toBe("DATABASE_URL=redis://[redacted:url-credentials]@localhost:6379/0");
  });
});

describe("redact: no false positives on ordinary output", () => {
  const lines = [
    "    at Object.<anonymous> (/Users/me/code/app/src/index.js:10:5)",
    "    at Module._compile (node:internal/modules/cjs/loader:1554:14)",
    "    at async Promise.all (index 0)",
    "Error: listen EADDRINUSE: address already in use :::3000",
    "TypeError: Cannot read properties of undefined (reading 'key')",
    'Warning: Each child in a list should have a unique "key" prop.',
    "commit 3f2a1b4c5d6e7f8091a2b3c4d5e6f708192a3b4c",
    "sha512-Oo+0REFV59/rz3gfJNKQiBlwfHaSESl1pcGyABQsnnIfWOFt6JNj5gCog2U6MLZ6qucc8rqkSI5XwYkgTLlXcQ==",
    "npm ERR! code ELIFECYCLE",
    "  ➜  Local:   http://localhost:5173/",
    "GET /api/users?page=2&limit=10 200 12ms",
    "webpack compiled with 1 warning in src/secret-key.ts:10:4",
    "The bearer of bad news arrived",
    "Traceback (most recent call last):",
    '  File "/home/me/app/main.py", line 12, in <module>',
    "error[E0382]: borrow of moved value: `token_stream`",
    "[12:00:01] token expired: please log in again",
    "for (const key of Object.keys(map)) {",
    "if (a.key === b.key) return key => key.id;",
    "~/code/app/node_modules/.pnpm/react@19.0.0/node_modules/react/index.js",
    "Downloading https://registry.npmjs.org/skeleton/-/skeleton-1.0.0.tgz",
    "user@example.com pushed to main",
    "PORT=3000",
    "",
  ];
  for (const line of lines) it(JSON.stringify(line.slice(0, 50)), () => expect(r(line)).toBe(line));

  it("a whole stack trace is untouched and counts are empty", () => {
    const text = lines.join("\n");
    const res = redact(text);
    expect(res.text).toBe(text);
    expect(res.counts).toEqual({});
  });

  it("handles empty input", () => {
    expect(redact("")).toEqual({ text: "", counts: {} });
  });
});

describe("redactCommand", () => {
  const c = (s: string) => redactCommand(s).text;
  it("redacts leading assignments but keeps the command readable", () => {
    expect(c("API_TOKEN=abc123def456 make deploy")).toBe("API_TOKEN=[redacted:env] make deploy");
    expect(c("PORT=3001 NODE_ENV=production npm start")).toBe("PORT=3001 NODE_ENV=production npm start");
    expect(c("PORT=3001 DB_PASS='two words' npm start")).toBe("PORT=3001 DB_PASS=[redacted:env] npm start");
    expect(c("GH_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789 gh pr list")).toBe("GH_TOKEN=[redacted:github-token] gh pr list");
    expect(c("npm run dev")).toBe("npm run dev");
    expect(c("curl -H 'Authorization: Bearer 0a1b2c3d4e5f6a7b8c9d' http://localhost:3000")).toBe("curl -H 'Authorization: Bearer [redacted:bearer]' http://localhost:3000");
    expect(c("psql postgres://me:pw@localhost/db")).toBe("psql postgres://[redacted:url-credentials]@localhost/db");
    expect(c("export AWS_PROFILE=prod-admin-1")).toBe("export AWS_PROFILE=[redacted:env]");
    expect(redactCommand("A_KEY=zzz999 B_KEY=yyy888 run").counts).toEqual({ env: 2 });
  });
});

describe("redactDeep", () => {
  it("redacts every string and keeps the shape", () => {
    const input = { a: "API_TOKEN=abc123def456", n: 3, ok: true, nil: null, list: ["Bearer 0a1b2c3d4e5f6a7b8c9d", { deep: "ghp_abcdefghijklmnopqrstuvwxyz0123456789" }] };
    const copy = JSON.parse(JSON.stringify(input));
    expect(redactDeep(input)).toEqual({
      a: "API_TOKEN=[redacted:env]", n: 3, ok: true, nil: null,
      list: ["Bearer [redacted:bearer]", { deep: "[redacted:github-token]" }],
    });
    expect(input).toEqual(copy); // not mutated
  });
});

describe("looksSecretFile", () => {
  it("flags secret-holding files", () => {
    for (const p of [
      ".env", ".env.local", ".env.production", "apps/web/.env", "config/prod.env", "server.pem", "certs/tls.key", "id_rsa",
      "/Users/me/.ssh/id_ed25519", "credentials.json", "cert.p12", ".npmrc", "secrets.yml", "secrets.json", "secret.txt",
      "service-account-prod.json", ".netrc", "terraform.tfvars", "release.keystore", "C:\\Users\\me\\.env",
    ]) expect(looksSecretFile(p), p).toBe(true);
  });
  it("does not flag templates, public keys or ordinary files", () => {
    for (const p of [
      ".env.example", ".env.sample", ".env.template", "id_rsa.pub", "id_ed25519.pub", "src/env.ts", "README.md", "package.json",
      "keyboard.ts", "src/keys.ts", "monkey.png", "environment.yml", "secretary.md", "",
    ]) expect(looksSecretFile(p), p).toBe(false);
  });
});

describe("a command redacted twice", () => {
  // (made here, so no file holds anything shaped like a real key)
  const TOKEN = ["ghp", "redactTwiceSecret0123456789abcdefghijkl"].join("_");
  const twice = (s: string) => redact(redactCommand(s).text).text;
  it("keeps the command after a leading assignment whose value is already out", () => {
    expect(twice(`API_TOKEN=${TOKEN} node server.js`)).toBe("API_TOKEN=[redacted:github-token] node server.js");
    expect(twice("API_TOKEN=hunter2abc make deploy")).toBe("API_TOKEN=[redacted:env] make deploy");
    expect(redact("export API_TOKEN=[redacted:env] make deploy").text).toBe("export API_TOKEN=[redacted:env] make deploy");
  });
  it("and still takes out what follows it: another assignment, a flag, a token", () => {
    expect(redact("API_TOKEN=[redacted:env] DB_PASSWORD=hunter2abc make deploy").text).toBe("API_TOKEN=[redacted:env] DB_PASSWORD=[redacted:env] make deploy");
    const out = redact(`API_TOKEN=[redacted:env] curl --password hunter2abc -H "Authorization: Bearer ${TOKEN}" https://x.test`).text;
    expect(out).not.toContain("hunter2abc");
    expect(out).not.toContain(TOKEN);
    expect(out).toContain("curl");
  });
  it("a secret's own line is still taken whole when its value is not yet out", () => {
    expect(redact("API_TOKEN=hunter2abc and more words").text).toBe("API_TOKEN=[redacted:env]");
    expect(redact("PASSWORD=[redacted:env]").text).toBe("PASSWORD=[redacted:env]");
  });
});
