import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("the production media policy permits local recording playback", () => {
  const config = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url)));
  const policy = config.headers.find(rule => rule.source === "/(.*)").headers
    .find(header => header.key.toLowerCase() === "content-security-policy").value;
  const media = policy.split(";").map(part => part.trim().split(/\s+/))
    .find(([name]) => name === "media-src");
  assert.ok(media?.includes("blob:"), "MediaRecorder playback requires blob: media URLs");
});
