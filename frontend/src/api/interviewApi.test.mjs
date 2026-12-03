import test from "node:test";
import assert from "node:assert/strict";
import {
  getIdentity,
  getHistory,
  getEvaluationDashboard,
} from "./interviewApi.js";

test("concurrent startup checks share a request and reuse the refreshed identity", async (t) => {
  const paths = [];
  t.mock.method(globalThis, "fetch", async (path) => {
    paths.push(path);
    return path.endsWith("/refresh")
      ? Response.json({ name: "Alex" })
      : Response.json({}, { status: 401 });
  });
  const results = await Promise.all([getIdentity(), getIdentity()]);
  assert.deepEqual(results, [{ name: "Alex" }, { name: "Alex" }]);
  assert.deepEqual(paths, ["/api/auth/me", "/api/auth/refresh"]);
});

test("parallel workspace requests refresh once and retry", async (t) => {
  let refreshes = 0;
  t.mock.method(globalThis, "fetch", async (path) => {
    if (path.endsWith("/refresh")) refreshes++;
    return Response.json({}, { status: refreshes ? 200 : 401 });
  });
  await Promise.all([getHistory(), getEvaluationDashboard()]);
  assert.equal(refreshes, 1);
});

test("server failures remain distinguishable from signed-out responses", async (t) => {
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({}, { status: 503 }),
  );
  await assert.rejects(getIdentity(), { status: 503 });
});
