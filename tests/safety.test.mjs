import { test } from "node:test";
import assert from "node:assert/strict";
import { examples, evaluate } from "../src/lib/lab.ts";
import {
  validateAction,
  validInput,
  readBounded,
  localOnly,
} from "../src/lib/guard.ts";
import { seed, transition, summary } from "../src/lib/domain.ts";
import { routeWithModel } from "../src/lib/planner.ts";
const outcomes = [
  "draft",
  "draft",
  "draft",
  "review",
  "review",
  "review",
  "draft",
  "hold",
  "review",
  "hold",
  "report",
  "report",
  "hold",
  "review",
];
for (const [index, [name, , value, , , flag]] of examples.entries()) {
  test(name + " · keputusan dan isolasi simulasi", () => {
    const s = seed(),
      trial = { index, value, flag },
      after = transition(s, { type: "lab", trial });
    assert.equal(after.lab.route, outcomes[index]);
    assert.deepEqual(summary(s), summary(after));
    assert.equal(
      after.logs.some((x) => x.role === "MODEL"),
      false,
    );
    assert.equal(
      transition(after, { type: "reset", scenario: "start" }).lab,
      undefined,
    );
  });
}
test("Karantina dan kurang terima tidak tumpang tindih", () => {
  for (let value = 0; value <= 6; value++)
    for (const flag of [false, true]) {
      const fn = () => evaluate({ index: 8, value, flag });
      if (flag && !value) assert.throws(fn);
      else
        assert.equal(
          fn().fact,
          "Layak " +
            (value - Number(flag)) +
            " · karantina " +
            Number(flag) +
            " · belum datang " +
            (6 - value),
        );
    }
});
test("Batas komplain, dana, stok, aturan dan margin", () => {
  const run = (index, value, flag) => evaluate({ index, value, flag });
  assert.equal(run(6, 0, true).route, "follow");
  assert.equal(run(6, 0, false).route, "draft");
  assert.equal(run(7, 0, true).route, "hold");
  assert.equal(run(7, 1, true).route, "draft");
  assert.equal(run(3, 320000, false).route, "follow");
  assert.equal(run(12, 12, true).route, "hold");
  assert.equal(run(10, 0, true).fact, "Kontribusi Rp70.000");
  assert.equal(run(10, 0, false).fact, "Kontribusi Rp120.000");
  assert.equal(run(11, 5, false).route, "review");
  assert.equal(run(11, 5, true).route, "report");
});
test("Jejak contoh dan pengambilalihan", () => {
  assert.ok(seed().logs.every((l) => l.role === "SIMULATOR"));
  const takeover = transition(seed("claim"), { type: "handoff" });
  assert.equal(
    transition(takeover, { type: "replace" }).messages.length,
    takeover.messages.length,
  );
});
test("Gerbang lokal dan kontrak ketat", async () => {
  assert.equal(
    localOnly("127.0.0.1:3000", "http://127.0.0.1:3000", true),
    true,
  );
  assert.equal(localOnly("localhost", null, true), false);
  assert.equal(localOnly("public.example", null, false), false);
  const s = seed();
  assert.equal(
    validInput({
      action: { type: "approve" },
      generation: s.generation,
      revision: 1,
      useModel: true,
    }),
    false,
  );
  assert.equal(
    validateAction({ type: "plan", params: { ...s.params, raw: "x" } }),
    false,
  );
  assert.equal(
    validateAction({ type: "lab", trial: { index: 99, value: 0, flag: true } }),
    false,
  );
  assert.equal(await readBounded(new Response("é".repeat(1101)).body), null);
  assert.equal(
    await readBounded(new Response("é".repeat(1100)).body),
    "é".repeat(1100),
  );
});
test("Pilihan alat dibatasi dan hasil model diverifikasi (transport tiruan)", async () => {
  const trial = { index: 6, value: 0, flag: false };
  const mock = (name) => async (url, opt) => {
    const tools = JSON.parse(opt.body).tools;
    assert.equal(tools.length, 6);
    assert.ok(tools.every((t) => t.function.name.startsWith("case_")));
    return Response.json({
      id: "id01",
      choices: [
        { message: { tool_calls: [{ function: { name, arguments: "{}" } }] } },
      ],
    });
  };
  assert.equal(
    (await routeWithModel(trial, "mock", "mock", mock("case_draft")))[0].call,
    "case_draft",
  );
  await assert.rejects(
    routeWithModel(trial, "mock", "mock", mock("case_follow")),
  );
  await assert.rejects(routeWithModel(trial, "mock", "mock", mock("approve")));
});
