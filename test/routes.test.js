import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it, before, after } from "node:test";
import request from "supertest";
import { createApp } from "../server.js";

describe("web UI", () => {
  let app;

  before(() => {
    process.env.GITHUB_LIEGE_TEST_AUTH = "1";
    process.env.SESSION_SECRET = "test-session-secret";
    app = createApp();
  });

  after(() => {
    delete process.env.GITHUB_LIEGE_TEST_AUTH;
  });

  it("serves the SPA shell", async () => {
    const res = await request(app).get("/");
    assert.equal(res.status, 200);
    assert.match(res.text, /id="app"/);
  });

  it("exposes all four screens in the client router", async () => {
    const appJs = await readFile(new URL("../public/app.js", import.meta.url), "utf8");
    assert.match(appJs, /renderLogin/);
    assert.match(appJs, /renderRepos/);
    assert.match(appJs, /renderConfigs/);
    assert.match(appJs, /renderApplyReview/);
    assert.match(appJs, /renderResult/);
  });

  it("returns signed-out auth status", async () => {
    const res = await request(app).get("/api/auth/status");
    assert.equal(res.status, 200);
    assert.equal(res.body.signedIn, false);
  });

  it("allows stub sign-in when test auth is enabled", async () => {
    const agent = request.agent(app);
    const login = await agent.post("/api/auth/test-login").send({});
    assert.equal(login.status, 200);
    assert.equal(login.body.user.login, "test-user");

    const status = await agent.get("/api/auth/status");
    assert.equal(status.body.signedIn, true);

    const configs = await agent.get("/api/configs");
    assert.equal(configs.status, 200);
    assert.ok(configs.body.configs.some((c) => c.name === "default"));
  });

  it("rejects an OAuth callback that carries no state", async () => {
    const env = {
      GITHUB_OAUTH_CLIENT_ID: "id",
      GITHUB_OAUTH_CLIENT_SECRET: "secret",
      GITHUB_OAUTH_CALLBACK_URL: "http://localhost/auth/github/callback",
    };
    Object.assign(process.env, env);
    try {
      const res = await request(app).get("/auth/github/callback?code=abc");
      assert.equal(res.status, 400);
      assert.match(res.text, /Invalid OAuth state/);
    } finally {
      for (const key of Object.keys(env)) delete process.env[key];
    }
  });

  it("lets only CONFIG_EDITORS change shared configs", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/test-login").send({});
    process.env.CONFIG_EDITORS = "someone-else";
    try {
      const put = await agent.put("/api/configs/default").send({});
      assert.equal(put.status, 403);
      const makeDefault = await agent.post("/api/configs/default/default").send({});
      assert.equal(makeDefault.status, 403);

      process.env.CONFIG_EDITORS = "someone-else, Test-User";
      // An empty body is refused before anything is written.
      const allowed = await agent.put("/api/configs/default").send({});
      assert.equal(allowed.status, 400);
    } finally {
      delete process.env.CONFIG_EDITORS;
    }
  });

  it("needs a session secret and refuses test sign-in in production", async () => {
    const secret = process.env.SESSION_SECRET;
    process.env.NODE_ENV = "production";
    try {
      delete process.env.SESSION_SECRET;
      assert.throws(() => createApp(), /SESSION_SECRET/);
      process.env.SESSION_SECRET = secret;
      const res = await request(createApp()).post("/api/auth/test-login").send({});
      assert.equal(res.status, 404);
    } finally {
      process.env.SESSION_SECRET = secret;
      delete process.env.NODE_ENV;
    }
  });

  it("answers 404 for a config that does not exist", async () => {
    const agent = request.agent(app);
    await agent.post("/api/auth/test-login").send({});
    assert.equal((await agent.get("/api/configs/nope")).status, 404);
  });

  it("requires sign-in for repos API", async () => {
    const res = await request(app).get("/api/repos");
    assert.equal(res.status, 401);
  });
});
