const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const prefix = fs.mkdtempSync(path.join(os.tmpdir(), "clouddeck-cli-"));
process.on("exit", () => fs.rmSync(prefix, { recursive: true, force: true }));
fs.writeFileSync(path.join(prefix, ".clouddeck-install"),
  `NO_SYSTEMD=0\nDATADIR=${prefix}\nETCDIR=${prefix}\nPANEL_PORT=3099\nAGENT_PORT=9011\nPROFILE=PREFIX=/old\nPANEL_PORT=2083\nPROFILE=recommended\n`);

// Keep tests isolated from installed services, user credentials and network access.
const mock = path.join(prefix, "mock.cjs");
fs.writeFileSync(mock, `
  const fs = require("node:fs");
  const exists = fs.existsSync;
  fs.existsSync = file => file === "/run/systemd/system" || exists(file);
  require("node:child_process").spawnSync = (cmd, args) => {
    if (process.env.NO_CALLS) throw Error("Unexpected command: " + cmd);
    if (cmd === "systemctl") {
      if (args[0] === "is-system-running") return { status: 0, stdout: "running" };
      if (args[0] === "is-active") {
        return { status: 0, stdout: args[1] === "clouddeck-agent" ? "active" : "inactive" };
      }
      return { status: 0, stdout: "" };
    }
    if (cmd !== "curl" || process.env.OFFLINE) return { status: 1 };
    const endpoint = new URL(args.at(-1)).pathname;
    const site = {domain:"example.org",root:"/srv/web",ssl:{enabled:true,expiresAt:"2001-01-01"}};
    const data = {
      "/v1/sites": {sites:[site]},
      "/v1/sites/example.org": site,
      "/v1/fleet/nodes/demo/ping": {id:"demo",name:"Test",host:"server",token:"private",status:"online",latencyMs:17},
      "/v1/security/scan": {score:71,findings:[{title:"Check",passed:false,severity:"medium",remediation:"Review"}]},
    };
    return { status: 0, stdout: JSON.stringify(data[endpoint] || {}) };
  };
`);

function run(args, options = {}, expected = 0) {
  const result = spawnSync(process.execPath, ["--require", mock, path.join(__dirname, "clouddeck"), ...args], {
    env: { CLOUDDECK_PREFIX: prefix, TERM: "xterm", COLUMNS: "80", ...options },
    encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.stderr);
  return expected ? result.stderr : result.stdout;
}

test("version tags have one v prefix", () => {
  const file = path.join(prefix, ".clouddeck-version");
  fs.writeFileSync(file, "v0.7.5\n");
  try {
    assert.match(run(["version"]), /CloudDeck\s+v0\.7\.5/);
    assert.equal(run(["version", "-q"]).trim(), "0.7.5");
  } finally {
    fs.unlinkSync(file);
  }
});

test("shared logos and CLI downloads stay in sync", () => {
  const read = name => fs.readFileSync(path.join(root, name));
  for (const name of ["clouddeck-192.png", "favicon.svg", "apple-touch-icon.png"]) {
    const site = read("site/public/assets/" + name);
    assert.deepEqual(read("panel/public/" + name), site);
    assert.deepEqual(read("site/assets/" + name), site);
  }
  for (const name of ["clouddeck", "clouddeck.ps1"]) {
    assert.deepEqual(read("scripts/" + name), read("site/public/" + name));
  }
});

test("help is scoped and does not execute commands", () => {
  const env = { NO_CALLS: "1" };
  assert.match(run(["help", "site"], env), /site create/);
  const output = run(["site", "delete", "example.org", "--help"], env);
  assert.match(output, /site delete/);
  assert.doesNotMatch(output, /site create/);
  assert.match(run(["statuz"], env, 2), /Did you mean 'clouddeck status'/);
});

test("status and tables adapt to the terminal", () => {
  for (const size of [32, 44, 80, 88, 112]) {
    for (const args of [[], ["status"], ["app", "list"], ["site", "list"]]) {
      const output = run(args, { COLUMNS: String(size), NO_COLOR: "1" });
      assert.doesNotMatch(output, /\x1b/);
      for (const line of output.split("\n")) assert.ok(line.length <= size, line);
    }
  }

  assert.match(run(["site", "list"]), /\/srv\/web/);
  assert.match(run(["version"], { FORCE_COLOR: "1" }), /\x1b/);
  assert.doesNotMatch(run(["version", "-q"]), /CloudDeck/);
});

test("status, security, fleet and SSL output reflect agent data", () => {
  const json = (...args) => JSON.parse(run([...args, "--json"], { FORCE_COLOR: "1" }));
  assert.equal(json("status").sitesCount, 1);
  assert.equal(json("security", "scan").score, 71);
  const node = json("fleet", "ping", "demo");
  assert.equal(node.latencyMs, 17);
  assert.ok(!("token" in node));
  assert.equal(json("ssl", "list")[0].status, "Expired");
  assert.match(run(["security", "scan"], { OFFLINE: "1" }, 1), /Agent request failed/);
});

test("inactive systemd services are never marked running", { skip: process.platform !== "linux" }, () => {
  const output = run(["status"]);
  assert.match(output, /Panel +inactive +http:.*3099/);
  assert.match(output, /Agent +Running +127.0.0.1:9011/);
  assert.match(output, /MariaDB +inactive/);
  assert.match(run(["cache", "status"]), /Status: +inactive/);
});
