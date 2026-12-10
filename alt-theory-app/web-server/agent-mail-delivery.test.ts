import assert from "node:assert/strict";
import { test } from "node:test";
import { AgentMailDelivery } from "./agent-mail-delivery.js";
import type { AgentMailEnvelope } from "./agent-mail.js";

test("outcomes share one five-second wake per receiver, separate from user operations", ({ mock }) => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const deliveries: Array<{ mail: Omit<AgentMailEnvelope, "delivered">; wake: boolean }> = [];
  const delivery = new AgentMailDelivery((mail, wake) => deliveries.push({ mail, wake }), () => null);
  const first = {
    at: new Date().toISOString(),
    from: "child-one", to: "lead", kind: "lifecycle",
    event: "completed", body: "first answer",
  } as const;
  delivery.send(first, "outcome");
  delivery.send({ ...first, event: "user-retry", body: "retrying" }, "user-operation");
  mock.timers.tick(2_000);
  delivery.send({ ...first, from: "child-two", event: "failed", body: "out of quota" }, "outcome");
  delivery.send({ ...first, to: "other-lead" }, "outcome");
  mock.timers.tick(2_999);
  assert.deepEqual(deliveries, []);
  mock.timers.tick(1);
  assert.deepEqual(deliveries.map(({ mail, wake }) => [mail.to, mail.event, wake]), [
    ["lead", "outcomes", true], ["lead", "user-retry", false],
  ]);
  assert.match(deliveries[0].mail.body, /child-one \[completed\]: first answer\n- child-two \[failed\]: out of quota/);
  mock.timers.tick(2_000);
  assert.equal(deliveries.at(-1)?.mail.to, "other-lead");
  assert.equal(deliveries.length, 3);
});
