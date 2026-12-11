import { expect, test } from "vitest";

import { buildState, toLite, type AgentLite, type HostData } from "./summary.js";

const T0 = Date.parse("2026-11-04T10:00:00Z");
let seq = 0;
function agent(over: Partial<AgentLite> = {}): AgentLite {
  seq++;
  return {
    id: over.id ?? `a${seq}`,
    title: `会话${seq}`,
    status: "idle",
    pendingPermissions: [],
    activeTurn: null,
    labels: {},
    archivedAt: null,
    attentionReason: null,
    updatedAt: new Date(T0 - seq * 1000).toISOString(),
    ...over,
  };
}
function host(serverId: string, label: string, agents: AgentLite[] | null): HostData {
  return {
    host: { serverId, label },
    agents: agents ? new Map(agents.map((a) => [a.id, a])) : null,
  };
}

test("nested children are filtered out; cross-host or missing parents are kept", () => {
  const parent = agent({ id: "p", status: "running" });
  const child = agent({ id: "c", status: "running", labels: { "paseo.parent-agent-id": "p" } });
  const childSameServer = agent({
    id: "c2",
    status: "running",
    labels: { "paseo.parent-agent-id": "p", "paseo.parent-server-id": "s1" },
  });
  const childOtherServer = agent({
    id: "c3",
    status: "running",
    labels: { "paseo.parent-agent-id": "p", "paseo.parent-server-id": "s9" },
  });
  const orphan = agent({
    id: "c4",
    status: "running",
    labels: { "paseo.parent-agent-id": "gone" },
  });
  const state = buildState(
    [host("s1", "Mac", [parent, child, childSameServer, childOtherServer, orphan])],
    1,
  );
  expect(state.running).toBe(3);
  expect(state.rows.map((r) => r.agentId).sort()).toEqual(["c3", "c4", "p"]);
});

test("classification priority is permission > error > running; archived and idle are ignored", () => {
  const state = buildState(
    [
      host("s1", "Mac", [
        agent({ id: "w1", status: "error", pendingPermissions: [{}] }),
        agent({ id: "w2", status: "running", attentionReason: "permission" }),
        agent({ id: "f1", status: "running", attentionReason: "error" }),
        agent({ id: "f2", status: "error" }),
        agent({ id: "r1", status: "running" }),
        agent({ id: "x1", status: "running", archivedAt: "2026-11-01T00:00:00Z" }),
        agent({ id: "i1", status: "idle", attentionReason: "finished" }),
      ]),
    ],
    1,
  );
  expect([state.waiting, state.failed, state.running]).toEqual([2, 2, 1]);
  const byId = Object.fromEntries(state.rows.map((r) => [r.agentId, r.status]));
  expect(byId.w1).toBe("waiting");
  expect(byId.w2).toBe("waiting");
  expect(byId.f1).toBe("failed");
});

test("ordering and clipping: waiting → failed → running, newest first within a status, at most 4 rows; offline hosts listed", () => {
  const started = "2026-11-04T09:00:00.000Z";
  const state = buildState(
    [
      host("s1", "Studio", [
        agent({
          id: "r-old",
          status: "running",
          updatedAt: "2026-11-04T08:00:00Z",
          activeTurn: { turnId: "t", startedAt: started },
        }),
        agent({ id: "r-new", status: "running", updatedAt: "2026-11-04T09:30:00Z", title: "" }),
        agent({ id: "f", status: "error", updatedAt: "2026-11-04T07:00:00Z" }),
      ]),
      host("s2", "mini", [
        agent({
          id: "w",
          status: "running",
          pendingPermissions: [{}],
          updatedAt: "2026-11-04T06:00:00Z",
        }),
        agent({ id: "r-mid", status: "running", updatedAt: "2026-11-04T09:00:00Z" }),
      ]),
      host("s3", "Laptop", null),
    ],
    123.5,
  );
  expect(state.rows.map((r) => r.agentId)).toEqual(["w", "f", "r-new", "r-mid"]);
  expect(state.rows[0].host).toBe("mini");
  expect(state.rows[2].title).toBe("新会话");
  expect(state.rows[0].since).toBeUndefined();
  expect(state.rows[1].since).toBeUndefined();
  expect(state.offline).toEqual(["Laptop"]);
  expect(state.updatedAt).toBe(123.5);
  // A running row carries since (the turn start, in seconds)
  const one = buildState(
    [
      host("s1", "Mac", [
        agent({ status: "running", activeTurn: { turnId: "t", startedAt: started } }),
      ]),
    ],
    1,
  );
  expect(one.rows[0].since).toBe(Date.parse(started) / 1000);
});

test("only failures and nothing running or waiting leaves rows empty", () => {
  const state = buildState([host("s1", "Mac", [agent({ status: "error" })])], 1);
  expect(state.failed).toBe(1);
  expect(state.rows).toEqual([]);
});

test("a row carries the workspace name: the workspace display name, else the directory name", () => {
  const a = agent({ status: "running", workspaceId: "w1", cwd: "/Users/x/projects/foo" });
  const b = agent({ status: "running", workspaceId: "w-unknown", cwd: "/Users/x/projects/bar/" });
  const c = agent({ status: "running" });
  const h: HostData = {
    host: { serverId: "s1", label: "Mac" },
    agents: new Map([a, b, c].map((x) => [x.id, x])),
    workspaces: new Map([["w1", { project: "订个包间工作区", title: null }]]),
  };
  const rows = buildState([h], T0 / 1000).rows;
  const byId = new Map(rows.map((r) => [r.agentId, r]));
  expect(byId.get(a.id)?.project).toBe("订个包间工作区");
  expect(byId.get(b.id)?.project).toBe("bar");
  expect("project" in (byId.get(c.id) ?? {})).toBe(false);
});

test("merged by workspace: one row per workspace, most urgent status wins, counts per workspace, row name from the workspace title", () => {
  const ws = new Map([
    ["w1", { project: "订个包间工作区", title: "检查安卓店小助绘画阴影" }],
    ["w2", { project: "宴小助工作区", title: null }],
  ]);
  const run1 = agent({
    status: "running",
    workspaceId: "w1",
    activeTurn: { turnId: "t1", startedAt: new Date(T0 - 600_000).toISOString() },
  });
  const run2 = agent({
    status: "running",
    workspaceId: "w1",
    activeTurn: { turnId: "t2", startedAt: new Date(T0 - 60_000).toISOString() },
  });
  const wait = agent({
    status: "running",
    workspaceId: "w2",
    pendingPermissions: [{}],
    title: "迁移数据",
  });
  const run3 = agent({ status: "running", workspaceId: "w2" });
  const h: HostData = {
    host: { serverId: "s1", label: "Mac" },
    agents: new Map([run1, run2, wait, run3].map((x) => [x.id, x])),
    workspaces: ws,
  };
  const st = buildState([h], T0 / 1000);
  expect(st.rows.length).toBe(2);
  expect(st.running).toBe(1);
  expect(st.waiting).toBe(1);
  expect(st.rows[0].status).toBe("waiting");
  expect(st.rows[0].agentId).toBe(wait.id);
  expect(st.rows[0].title).toBe("迁移数据");
  expect(st.rows[0].project).toBe("宴小助工作区");
  expect("since" in st.rows[0]).toBe(false);
  expect(st.rows[1].title).toBe("检查安卓店小助绘画阴影");
  expect(st.rows[1].project).toBe("订个包间工作区");
  expect(st.rows[1].since).toBe((T0 - 600_000) / 1000);
});

const PARENT = "paseo.parent-agent-id";
const iso = (ms: number) => new Date(ms).toISOString();

test("root idle, child running: one running row for the workspace, opening the child, named by the workspace title / root title", () => {
  const started = iso(T0 - 300_000);
  const root = agent({
    id: "root",
    title: "主会话",
    workspaceId: "w1",
    updatedAt: iso(T0 - 50_000),
  });
  const kid = agent({
    id: "kid",
    title: "子会话",
    workspaceId: "w1",
    status: "running",
    labels: { [PARENT]: "root" },
    activeTurn: { turnId: "t", startedAt: started },
    updatedAt: iso(T0 - 1000),
  });
  const ws = new Map([["w1", { project: "宴小助", title: "修登录页" }]]);
  const h: HostData = {
    host: { serverId: "s1", label: "Mac" },
    agents: new Map([root, kid].map((x) => [x.id, x])),
    workspaces: ws,
  };
  const st = buildState([h], T0 / 1000);
  expect(st.running).toBe(1);
  expect(st.rows).toEqual([
    {
      serverId: "s1",
      agentId: "kid",
      host: "Mac",
      title: "修登录页",
      project: "宴小助",
      status: "running",
      since: Date.parse(started) / 1000,
    },
  ]);
  // Without a workspace title the root's title is used, never the child's
  const noTitle = buildState(
    [{ ...h, workspaces: new Map([["w1", { project: "宴小助", title: null }]]) }],
    T0 / 1000,
  );
  expect(noTitle.rows[0].title).toBe("主会话");
  // The child's updatedAt takes part in ordering
  const other = agent({ id: "other", status: "running", updatedAt: iso(T0 - 20_000) });
  const order = buildState(
    [{ ...h, agents: new Map([root, kid, other].map((x) => [x.id, x])) }],
    T0 / 1000,
  );
  expect(order.rows.map((r) => r.agentId)).toEqual(["kid", "other"]);
});

test("child waiting makes the workspace waiting; a failed child does not make it failed", () => {
  const root = agent({ id: "r1", workspaceId: "w1", status: "running" });
  const waitKid = agent({
    id: "k1",
    workspaceId: "w1",
    labels: { [PARENT]: "r1" },
    pendingPermissions: [{ id: "p" }],
  });
  const st = buildState([host("s1", "Mac", [root, waitKid])], T0 / 1000);
  expect([st.waiting, st.running]).toEqual([1, 0]);
  expect(st.rows[0].agentId).toBe("k1");
  expect(st.rows[0].status).toBe("waiting");
  expect("since" in st.rows[0]).toBe(false);

  const idleRoot = agent({ id: "r2", workspaceId: "w2" });
  const failKid = agent({
    id: "k2",
    workspaceId: "w2",
    status: "error",
    labels: { [PARENT]: "r2" },
  });
  const st2 = buildState([host("s1", "Mac", [idleRoot, failKid])], T0 / 1000);
  expect([st2.failed, st2.running, st2.waiting]).toEqual([0, 0, 0]);
  // Root running + child failed: still running, opening the root
  const st3 = buildState(
    [host("s1", "Mac", [{ ...idleRoot, status: "running" }, failKid])],
    T0 / 1000,
  );
  expect([st3.failed, st3.running]).toEqual([0, 1]);
  expect(st3.rows[0].agentId).toBe("r2");
});

test("grandchildren count too; a child of an archived parent is top-level; a cross-host parent is not nesting", () => {
  const root = agent({ id: "g0", workspaceId: "w1" });
  const mid = agent({ id: "g1", workspaceId: "w1", labels: { [PARENT]: "g0" } });
  const leaf = agent({
    id: "g2",
    workspaceId: "w1",
    status: "running",
    labels: { [PARENT]: "g1", "paseo.parent-server-id": "s1" },
  });
  const st = buildState([host("s1", "Mac", [root, mid, leaf])], T0 / 1000);
  expect(st.running).toBe(1);
  expect(st.rows.map((r) => r.agentId)).toEqual(["g2"]);

  const archivedParent = agent({ id: "ap", title: "旧主会话", archivedAt: iso(T0) });
  const orphan = agent({ id: "oc", title: "子", status: "running", labels: { [PARENT]: "ap" } });
  const st2 = buildState([host("s1", "Mac", [archivedParent, orphan])], T0 / 1000);
  expect(st2.rows.map((r) => [r.agentId, r.title])).toEqual([["oc", "子"]]);

  const remoteKid = agent({
    id: "rk",
    status: "running",
    labels: { [PARENT]: "g0", "paseo.parent-server-id": "s9" },
  });
  const st3 = buildState([host("s1", "Mac", [root, remoteKid])], T0 / 1000);
  expect(st3.rows.map((r) => r.agentId)).toEqual(["rk"]);
});

test("toLite keeps only notification fields: tool input dropped, description clipped to 300 chars", () => {
  const lite = toLite({
    ...agent({ id: "pl" }),
    pendingPermissions: [
      {
        id: "r1",
        name: "Bash",
        kind: "tool",
        description: "d".repeat(400),
        input: { command: "x" },
      },
    ],
  } as unknown as AgentLite);
  const perm = lite.pendingPermissions[0];
  expect(perm.description?.length).toBe(300);
  expect("input" in perm).toBe(false);

  const longError = `错${"x".repeat(400)}`;
  const withError = toLite({ ...agent({ id: "e1" }), lastError: longError } as AgentLite);
  expect(Array.from(withError.lastError ?? "").length).toBe(200);
});
