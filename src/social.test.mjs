import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  initializeTestEnvironment,
  assertFails,
} from "@firebase/rules-unit-testing";
import * as f from "firebase/firestore";
import { socialStore, totals, bars } from "../web/social-store.mjs";
const env = await initializeTestEnvironment({
  projectId: "demo-napzo-010",
  firestore: { rules: readFileSync("firestore.rules", "utf8") },
});
try {
  const db = (u) =>
    env
      .authenticatedContext(u, { firebase: { sign_in_provider: "google.com" } })
      .firestore();
  const x = db("alice"),
    y = db("bob"),
    a = socialStore(f, x, "alice"),
    b = socialStore(f, y, "bob");
  const profile = (handle, mode = "public") => ({
    handle,
    name: handle.toUpperCase(),
    photo: "",
    bio: "",
    mode,
  });
  await a.save(profile("alice", "private"));
  assert.equal((await b.search("ali")).length, 0);
  await assertFails(b.get("people", "alice"));
  await b.save(profile("bobby"));
  await assert.rejects(b.save(profile("alice")), /taken/);
  await a.save(profile("alice", "followers"));
  assert.equal((await b.search("@al"))[0].name, "ALICE");
  await b.act("follow", "alice");
  assert.equal((await a.connections()).incoming[0].state, "pending");
  await assertFails(
    f.updateDoc(f.doc(y, "links11", "bob:alice"), { state: "accepted" }),
  );
  await assertFails(b.get("people", "alice"));
  await a.act("approve", "bob");
  assert.equal((await b.get("people", "alice")).handle, "alice");
  const r = {
    time: Date.now(),
    demo: false,
    trigger: 0,
    transport: 2,
    city: "Jakarta",
    meters: 7200,
    seconds: 1800,
  };
  const rows = [r, { ...r, demo: true }, { ...r, trigger: 5 }];
  await f.setDoc(f.doc(x, "notebooks", "alice"), { history: rows, saved: [] });
  assert.deepEqual((await a.metrics()).summary, {
    count: 2,
    trips: 1,
    meters: 7200,
    seconds: 1800,
    longest: 7200,
    cities: 1,
    favorite: 2,
    measured: 1,
    timed: 1,
  });
  assert.equal(bars(rows, "week").at(-1).count, 1);
  assert.equal((await b.get("metrics", "alice")).meters, 7200);
  await assertFails(f.getDoc(f.doc(y, "notebooks", "alice")));
  await assertFails(
    f.setDoc(f.doc(y, "metrics11", "bob"), { ...totals([]), place: "secret" }),
  );
  await a.act("follow", "bob");
  await a.act("block", "bob");
  assert.equal((await b.connections()).outgoing.length, 0);
  await assertFails(b.get("metrics", "alice"));
  await assertFails(b.act("follow", "alice"));
  await a.act("unblock", "bob");
  await a.save(profile("alicia"));
  await b.act("follow", "alice");
  assert.equal((await b.connections()).outgoing[0].state, "accepted");
  await b.act("unfollow", "alice");
  await b.act("report", "alice", "spam");
  await assertFails(b.get("reports", "bob:alice"));
  await assertFails(
    f.getDoc(
      f.doc(env.unauthenticatedContext().firestore(), "people11", "alice"),
    ),
  );
  await a.save(profile("alicia", "private"));
  await assertFails(b.get("metrics", "alice"));
  assert.equal((await b.search("ali")).length, 0);
  console.log(
    "PASS private, public, followers, requests, rename, blocks, reports, anonymous, aggregate isolation",
  );
} finally {
  await env.cleanup();
}
