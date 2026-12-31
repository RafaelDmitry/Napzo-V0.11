// Public statistics have a deliberately fixed shape. Trips and places stay in notebooks.
export function totals(rows) {
  const counts = Array(7).fill(0),
    cities = new Set();
  const s = {
    count: 0,
    trips: 0,
    meters: 0,
    seconds: 0,
    longest: 0,
    cities: 0,
    favorite: -1,
    measured: 0,
    timed: 0,
  };
  for (const row of rows) {
    if (row.demo !== false) continue;
    s.count++;
    if (row.trigger === 5) continue;
    s.trips++;
    counts[row.transport]++;
    if (row.city && typeof row.city === "string")
      cities.add(row.city.trim().toLowerCase());
    if (
      Number.isInteger(row.meters) &&
      row.meters >= 0 &&
      row.meters <= 60000000
    ) {
      s.measured++;
      s.meters += row.meters;
      s.longest = Math.max(s.longest, row.meters);
    }
    if (
      Number.isInteger(row.seconds) &&
      row.seconds >= 0 &&
      row.seconds <= 31536000
    ) {
      s.seconds += row.seconds;
      s.timed++;
    }
  }
  s.cities = cities.size;
  if (s.trips) s.favorite = counts.indexOf(Math.max(...counts));
  return s;
}
export function bars(rows, range, now = new Date()) {
  const y = now.getFullYear(),
    m = now.getMonth(),
    d = now.getDate();
  const size =
    range === "year"
      ? 12
      : range === "month"
        ? new Date(y, m + 1, 0).getDate()
        : 7;
  return Array.from({ length: size }, (_, i) => {
    const date =
      range === "year"
        ? new Date(y, i, 1)
        : new Date(y, m, range === "month" ? 1 + i : d - 6 + i);
    const end =
      range === "year"
        ? new Date(y, i + 1, 1)
        : new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
    return {
      date,
      count: rows.filter(
        (r) =>
          r.demo === false && r.trigger !== 5 && r.time >= date && r.time < end,
      ).length,
    };
  });
}
export function socialStore(f, db, uid) {
  const {
    doc,
    collection,
    getDocFromServer,
    getDocsFromServer,
    runTransaction,
    writeBatch,
    serverTimestamp,
    query,
    where,
    orderBy,
    startAt,
    endAt,
    limit,
  } = f;
  const ref = (c, id) => doc(db, c + "11", id);
  const get = async (c, id) => (await getDocFromServer(ref(c, id))).data();
  const list = async (c, ...terms) =>
    (
      await getDocsFromServer(query(collection(db, c + "11"), ...terms))
    ).docs.map((d) => ({ ...d.data(), id: d.id }));
  const pair = (a, b) => a + ":" + b;
  async function save(input) {
    const p = {
      ...input,
      handle: input.handle.trim().toLowerCase(),
      name: input.name.trim(),
      bio: input.bio.trim(),
    };
    if (
      !/^[a-z0-9_]{3,24}$/.test(p.handle) ||
      !p.name ||
      p.name.length > 45 ||
      p.bio.length > 180
    )
      throw Error("invalid");
    return runTransaction(db, async (tx) => {
      const own = ref("people", uid),
        before = (await tx.get(own)).data();
      if (before?.handle !== p.handle) {
        const key = ref("handles", p.handle);
        try {
          if ((await tx.get(key)).exists()) throw Error("taken");
        } catch (e) {
          if (e.code === "permission-denied") throw Error("taken");
          throw e;
        }
        tx.set(key, { uid });
        if (before) tx.delete(ref("handles", before.handle));
      }
      tx.set(own, { ...p, since: before?.since || serverTimestamp() });
      if (p.mode === "private") tx.delete(ref("directory", uid));
      else
        tx.set(ref("directory", uid), {
          name: p.name,
          key: p.name.toLowerCase(),
          handle: p.handle,
          mode: p.mode,
        });
    });
  }
  async function connections() {
    const [incoming, outgoing, blocks] = await Promise.all([
      list("links", where("b", "==", uid)),
      list("links", where("a", "==", uid)),
      list("blocks", where("a", "==", uid)),
    ]);
    return { incoming, outgoing, blocks };
  }
  async function search(input) {
    const key = input.trim().toLowerCase().replace(/^@/, "");
    if (key.length < 2) return [];
    const results = await Promise.all(
      ["handle", "key"].map((k) =>
        list(
          "directory",
          orderBy(k),
          startAt(key),
          endAt(key + "\uf8ff"),
          limit(15),
        ),
      ),
    );
    const unique = new Map(
      results
        .flat()
        .filter((r) => r.id !== uid)
        .map((r) => [r.id, r]),
    );
    return [...unique.values()].slice(0, 15);
  }
  async function act(type, other, reason) {
    const fwd = ref("links", pair(uid, other)),
      rev = ref("links", pair(other, uid)),
      block = ref("blocks", pair(uid, other));
    const b = writeBatch(db);
    if (type === "follow") {
      const entry = await get("directory", other);
      if (!entry) throw Error("missing");
      b.set(fwd, {
        a: uid,
        b: other,
        state: entry.mode === "public" ? "accepted" : "pending",
      });
    } else if (type === "unfollow") b.delete(fwd);
    else if (type === "approve") b.update(rev, { state: "accepted" });
    else if (type === "remove") b.delete(rev);
    else if (type === "block") {
      return runTransaction(db, async (tx) => {
        const x = await tx.get(fwd),
          y = await tx.get(rev);
        if (x.exists()) tx.delete(fwd);
        if (y.exists()) tx.delete(rev);
        tx.set(block, { a: uid, b: other });
      });
    } else if (type === "unblock") b.delete(block);
    else if (type === "report")
      b.set(ref("reports", pair(uid, other)), {
        a: uid,
        b: other,
        reason,
        at: serverTimestamp(),
      });
    else throw Error("action");
    await b.commit();
  }
  return {
    get,
    save,
    connections,
    search,
    act,
    metrics: async () =>
      runTransaction(db, async (tx) => {
        const book = (await tx.get(doc(db, "notebooks", uid))).data() || {
          history: [],
        };
        const summary = totals(book.history);
        // Opening multiple profiles shouldn't spend a write on identical totals.
        const previous = (await tx.get(ref("metrics", uid))).data();
        if (
          !previous ||
          Object.keys(summary).some((key) => previous[key] !== summary[key])
        )
          tx.set(ref("metrics", uid), summary);
        return { summary, history: book.history };
      }),
  };
}
