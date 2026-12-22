import { describe, expect, it } from "vitest";
import { HaltoApi } from "../credentials/HaltoApi.credentials";
import { checkBaseUrl } from "../nodes/Halto/logic";

// Ninth check: the credential's "Test" sent the agent key to whatever URL was typed, plain http included. Its n8n
// expression now picks the typed URL only when this pattern matches it, and an address that never resolves otherwise.
const expr = String(new HaltoApi().test.request.baseURL);
const m = /^=\{\{\/(.+)\/\.test\(\$credentials\.baseUrl\.trim\(\)\) \? \$credentials\.baseUrl\.trim\(\)\.replace\(\/\\\/\+\$\/, ''\) : '(https:\/\/[^']+\.invalid)'\}\}$/s.exec(expr);

describe("the credential test sends the key only where the nodes would", () => {
  it("has the expected shape", () => {
    expect(m, expr).not.toBeNull();
  });
  const allowed = (u: string) => new RegExp(m![1]!).test(u.trim());

  it("never to a plain http address other than this computer", () => {
    for (const u of ["http://www.halto.tech", "http://www.halto.tech/", "http://localhost.evil.example", "http://localhost@evil.example", "ftp://x.example", "www.halto.tech"]) {
      expect(checkBaseUrl(u), u).toHaveProperty("error");
      expect(allowed(u), u).toBe(false);
    }
    expect(new URL(m![2]!).hostname).toMatch(/\.invalid$/);
  });

  it("to https, or http on this computer", () => {
    for (const u of ["https://www.halto.tech/", "http://localhost:3000", "http://127.0.0.1:3000/", "http://[::1]:3000"]) {
      expect(checkBaseUrl(u), u).toHaveProperty("url");
      expect(allowed(u), u).toBe(true);
    }
  });
});
