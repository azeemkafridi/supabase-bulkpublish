import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BulkPublishClient,
  BulkPublishError,
  buildPostBody,
  charLimitFor,
  checkCharLimits,
  effectiveSchedule,
  isTransient,
  nextUtcMidnight,
  serverKey,
  needsChannelSets,
  outcomeFor,
  parseMediaRef,
  resolveChannels,
  resolveDiscordChannel,
  RowError,
  safeEqual,
  validateRow,
} from "../supabase/functions/bulkpublish/core.ts";

const channels = [
  { id: 1, platform: "x", accountName: "acme" },
  { id: 2, platform: "linkedin", accountName: "Acme Inc" },
  { id: 3, platform: "x", accountName: "acme_support" },
  { id: 4, platform: "instagram", accountName: "acme.ig", isActive: false },
  { id: 5, platform: "discord", accountName: "Acme Server" },
];
const sets = [{ id: 9, name: "Launch", channelIds: [2, 3] }];

test("platform name selects every active channel on it", () => {
  assert.deepEqual(resolveChannels(["x"], channels).map((c) => c.id), [1, 3]);
});

test("ids, account names and sets resolve; duplicates collapse", () => {
  const ids = resolveChannels(["2", "acme", "launch", "x"], channels, sets).map((c) => c.id).sort();
  assert.deepEqual(ids, [1, 2, 3]);
});

test("inactive channels and unknown names are refused with the choices", () => {
  assert.throws(() => resolveChannels(["instagram"], channels), (e: Error) =>
    e instanceof RowError && /not found/.test(e.message) && /linkedin \(Acme Inc\)/.test(e.message));
});

test("caption limits name each platform that is over", () => {
  const targets = resolveChannels(["x", "linkedin"], channels);
  assert.equal(checkCharLimits("a".repeat(280), targets), null);
  assert.match(checkCharLimits("a".repeat(281), targets) || "", /x allows 280/);
});

test("telegram: Markdown marks and link addresses do not count toward 4096", () => {
  const tg = [{ id: 20, platform: "telegram", accountName: "acme_channel" }];
  const link = "[a](https://example.com/" + "p".repeat(100) + ")";
  const caption = "x".repeat(4000) + link.repeat(40); // 4040 visible, far more typed
  assert.ok([...caption].length > 4096);
  assert.equal(checkCharLimits(caption, tg), null);
  assert.equal(checkCharLimits("**" + "x".repeat(4096) + "**", tg), null);
  assert.match(
    checkCharLimits("**" + "x".repeat(4097) + "**", tg) || "",
    /telegram allows 4096 \(it counts 4097, leaving out Markdown marks and link addresses\)/,
  );
  // Marks that are not formatting count as typed.
  assert.match(checkCharLimits("_".repeat(4097), tg) || "", /telegram allows 4096\. /);
});

test("x: a paid X subscription allows 25,000 characters", () => {
  const premium = { id: 10, platform: "x", accountName: "acme_pro", metadata: { xSubscription: "Premium" } };
  const plus = { id: 11, platform: "x", accountName: "acme_plus", metadata: { xSubscription: "PremiumPlus" } };
  const basic = { id: 12, platform: "x", accountName: "acme_basic", metadata: { xSubscription: "Basic" } };
  const none = { id: 13, platform: "x", accountName: "acme_free", metadata: { xSubscription: "None" } };
  const unknown = { id: 14, platform: "x", accountName: "acme_old", metadata: {} };
  const caption = "a".repeat(1000);

  assert.equal(checkCharLimits(caption, [premium]), null);
  assert.equal(checkCharLimits(caption, [premium, plus, basic]), null);
  assert.equal(charLimitFor("x", [premium, plus]), 25000);
  assert.match(checkCharLimits("a".repeat(25001), [premium]) || "", /x allows 25000/);

  // One standard account among them keeps the whole post at 280.
  assert.match(checkCharLimits(caption, [premium, none]) || "", /x allows 280/);
  assert.match(checkCharLimits(caption, [none]) || "", /x allows 280.*paid X subscription.*reconnect/);
  assert.match(checkCharLimits(caption, [unknown]) || "", /x allows 280/);
  assert.match(checkCharLimits(caption, [{ id: 15, platform: "x", accountName: "a", metadata: null }]) || "", /x allows 280/);
  assert.match(checkCharLimits(caption, [{ ...premium, metadata: { xSubscription: "PremiumLite" } }]) || "", /x allows 280/);
  // X gives tier names only as examples, so spelling and case variants count.
  for (const tier of ["premium", "PREMIUM", "Premium+", "premium_plus", " basic "]) {
    assert.equal(checkCharLimits(caption, [{ ...premium, metadata: { xSubscription: tier } }]), null, tier);
  }

  // Other platforms are unaffected, and only an X refusal carries the hint.
  assert.equal(charLimitFor("linkedin", [premium]), 3000);
  assert.equal(charLimitFor("shopify", []), 100000);
  assert.equal(charLimitFor("webflow", []), 100000);
  assert.equal(charLimitFor("dribbble", []), 5000);
  assert.equal(charLimitFor("wordpress", []), 100000);
  assert.equal(charLimitFor("wpcom", []), 100000);
  assert.equal(charLimitFor("ghost", []), 100000);
  assert.equal(charLimitFor("devto", []), 100000);
  assert.equal(charLimitFor("blogger", []), 100000);
  assert.equal(charLimitFor("lemmy", []), 10000);
  assert.equal(charLimitFor("website", []), 100000);
  const li = checkCharLimits("a".repeat(3001), [premium, channels[1]]) || "";
  assert.match(li, /linkedin allows 3000/);
  assert.doesNotMatch(li, /paid X subscription/);
});

test("emoji count as one character", () => {
  assert.equal(checkCharLimits("😀".repeat(280), resolveChannels(["x"], channels)), null);
});

test("discord: picks by name or id, refuses when nothing can be chosen", () => {
  const server = channels[4];
  const opts = [{ id: "111", name: "general" }, { id: "222", name: "news" }];
  assert.equal(resolveDiscordChannel("#news", server, opts), "222");
  assert.equal(resolveDiscordChannel("111", server, opts), "111");
  assert.equal(resolveDiscordChannel(null, { ...server, metadata: { channelId: "111" } }, opts), null);
  assert.throws(() => resolveDiscordChannel(null, server, opts), /#general, #news/);
  assert.throws(() => resolveDiscordChannel("random", server, opts), RowError);
});

test("row validation", () => {
  const base = {
    id: 1, caption: "hi", channels: ["x"], media: [], scheduled_at: null, timezone: null,
    request_approval: false, discord_channel: null, status: "posting", bulkpublish_post_id: null,
  };
  const now = Date.parse("2026-11-24T12:00:00Z");
  assert.doesNotThrow(() => validateRow(base, now));
  assert.throws(() => validateRow({ ...base, caption: "  " }, now), /Caption is empty/);
  assert.throws(() => validateRow({ ...base, channels: [" "] }, now), /No channels/);
  // A time already passed is not an error: the row was picked up late.
  assert.doesNotThrow(() => validateRow({ ...base, scheduled_at: "2026-11-24T11:00:00Z" }, now));
  assert.throws(() => validateRow({ ...base, scheduled_at: "soon" }, now), /not a valid time/);
});

test("media refs: storage paths and URLs", () => {
  assert.deepEqual(parseMediaRef("storage:images/launch/hero.png"), {
    kind: "storage", bucket: "images", path: "launch/hero.png", filename: "hero.png",
  });
  assert.equal(parseMediaRef("storage://images/a.jpg").kind, "storage");
  const u = parseMediaRef("https://cdn.example.com/a%20b.jpg?x=1");
  assert.equal(u.kind, "url");
  assert.equal(u.filename, "a b.jpg");
  assert.deepEqual(parseMediaRef("bulkpublish:1234"), { kind: "library", id: 1234 });
  assert.throws(() => parseMediaRef("bulkpublish:abc"), RowError);
  assert.throws(() => parseMediaRef("ftp://x/y.png"), RowError);
  assert.throws(() => parseMediaRef("hero.png"), RowError);
});

test("post body: now, scheduled, approval with and without a time", () => {
  const now = Date.parse("2026-11-24T12:00:00Z");
  assert.deepEqual(buildPostBody({ caption: "hi", channelIds: [1, 2] }), {
    content: "hi", channels: [{ channelId: 1 }, { channelId: 2 }], mediaFiles: [], status: "draft",
  });

  const scheduled = buildPostBody({
    caption: "hi", channelIds: [1], scheduledAt: "2026-12-01 09:00:00+00", timezone: "Europe/Berlin",
  });
  assert.equal(scheduled.status, "scheduled");
  assert.equal(scheduled.scheduledAt, "2026-12-01T09:00:00.000Z");
  assert.equal(scheduled.timezone, "Europe/Berlin");
  assert.equal(scheduled.publishWhenApproved, undefined);

  const held = buildPostBody({ caption: "hi", channelIds: [1], requestApproval: true, now });
  assert.equal(held.status, "scheduled");
  assert.equal(held.scheduledAt, "2026-11-24T12:00:00.000Z");
  assert.equal(held.publishWhenApproved, true);
  assert.equal(held.requestApproval, true);

  const discord = buildPostBody({ caption: "hi", channelIds: [5], platformSpecific: { discord: { 5: { channelId: "1" } } } });
  assert.deepEqual(discord.platformSpecific, { discord: { 5: { channelId: "1" } } });
  assert.equal(buildPostBody({ caption: "hi", channelIds: [1], platformSpecific: {} }).platformSpecific, undefined);
});

const now = Date.parse("2026-11-24T12:00:00Z");

test("outcome: all published → posted with URLs", () => {
  const u = outcomeFor({
    id: 7, status: "published",
    postPlatforms: [
      { platform: "x", channelId: 1, status: "published", platformUrl: "https://x.com/acme/status/1" },
      { platform: "linkedin", channelId: 2, status: "published", platformUrl: null },
    ],
  }, now);
  assert.equal(u.status, "posted");
  assert.equal(u.next_check_at, null);
  assert.match(u.result || "", /x: https:\/\/x.com/);
  assert.equal(u.post_urls?.length, 2);
});

test("outcome: mixed → partial; unconfirmed is never called posted", () => {
  const u = outcomeFor({
    id: 7, status: "partial",
    postPlatforms: [
      { platform: "x", status: "published", platformUrl: "u" },
      { platform: "linkedin", status: "unconfirmed" },
    ],
  }, now);
  assert.equal(u.status, "partial");
  assert.match(u.result || "", /linkedin UNCONFIRMED: .*posted twice/);
});

test("outcome: all failed → failed with each error", () => {
  const u = outcomeFor({ id: 7, status: "failed", postPlatforms: [{ platform: "x", status: "failed", errorMessage: "Duplicate" }] }, now);
  assert.equal(u.status, "failed");
  assert.match(u.result || "", /x FAILED: Duplicate/);
});

test("outcome: still publishing → check again shortly, then less often", () => {
  const post = { id: 7, status: "publishing", postPlatforms: [{ platform: "x", status: "publishing" }] };
  const u = outcomeFor(post, now);
  assert.equal(u.status, "posting");
  assert.equal(u.next_check_at, "2026-11-24T12:00:30.000Z");
  assert.equal(outcomeFor(post, now, "2026-11-24T11:40:00Z").next_check_at, "2026-11-24T12:05:00.000Z");
  assert.equal(outcomeFor(post, now, "2026-11-24T09:00:00Z").next_check_at, "2026-11-24T12:30:00.000Z");
});

test("outcome: failed post with no destinations settles instead of looping", () => {
  assert.equal(outcomeFor({ id: 7, status: "failed", postPlatforms: [] }, now).status, "failed");
  assert.equal(outcomeFor({ id: 7, status: "published", postPlatforms: [] }, now).status, "posted");
});

test("outcome: scheduled → checked a minute after its time", () => {
  const u = outcomeFor({ id: 7, status: "scheduled", scheduledAt: "2026-12-01T09:00:00.000Z", postPlatforms: [] }, now);
  assert.equal(u.status, "scheduled");
  assert.equal(u.next_check_at, "2026-12-01T09:01:00.000Z");
});

test("outcome: approval pending, rejected, approved too late", () => {
  assert.equal(outcomeFor({ id: 7, status: "scheduled", approvalStatus: "pending" }, now).status, "pending_approval");
  const rejected = outcomeFor({ id: 7, status: "draft", approvalStatus: "rejected", rejectionReason: "Off brand" }, now);
  assert.equal(rejected.status, "failed");
  assert.match(rejected.result || "", /Off brand/);
  const late = outcomeFor({ id: 7, status: "draft", approvalStatus: "approved" }, now);
  assert.equal(late.status, "failed");
  assert.match(late.result || "", /new time/);
  assert.match(outcomeFor({ id: 7, status: "draft", approvalStatus: "none" }, now).result || "", /is a draft/);
  assert.equal(
    outcomeFor({ id: 7, status: "scheduled", approvalStatus: "pending" }, now).next_check_at,
    "2026-11-24T13:00:00.000Z",
  );
});

test("client: bearer auth, JSON body, API errors carry status and code", async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith("/publish")) {
      return new Response(JSON.stringify({ error: { message: "Needs approval", code: "APPROVAL_REQUIRED" } }), { status: 403 });
    }
    return new Response(JSON.stringify({ id: 7 }), { status: 201 });
  }) as unknown as typeof fetch;
  const bp = new BulkPublishClient({ apiKey: "bp_test", baseUrl: "https://example.test/", fetchImpl: fakeFetch });

  assert.deepEqual(await bp.createPost({ content: "hi" }), { id: 7 });
  assert.equal(calls[0].url, "https://example.test/api/posts");
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, "Bearer bp_test");
  assert.equal(calls[0].init.body, JSON.stringify({ content: "hi" }));

  await assert.rejects(bp.publishPost(7), (e: unknown) =>
    e instanceof BulkPublishError && e.status === 403 && e.code === "APPROVAL_REQUIRED");
});

test("client: media upload is multipart with the file under 'file'", async () => {
  let form: FormData | null = null;
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    form = init.body as FormData;
    assert.equal((init.headers as Record<string, string>)["Content-Type"], undefined);
    return new Response(JSON.stringify({ file: { id: 3 } }), { status: 201 });
  }) as unknown as typeof fetch;
  const bp = new BulkPublishClient({ apiKey: "k", fetchImpl: fakeFetch });
  assert.deepEqual(await bp.uploadMedia(new Blob(["x"], { type: "image/png" }), "a.png"), { id: 3 });
  const file = (form as unknown as FormData).get("file") as File;
  assert.equal(file.name, "a.png");
});

test("channel sets are optional", async () => {
  const bp = new BulkPublishClient({
    apiKey: "k",
    fetchImpl: (async () => new Response("nope", { status: 500 })) as unknown as typeof fetch,
  });
  assert.deepEqual(await bp.listChannelSets(), []);
});

test("secret compare", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abd"), false);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual("", "x"), false);
});

test("passing errors are retried; the daily allowance and row problems are not", () => {
  assert.equal(isTransient(new BulkPublishError("x", 429, "RATE_LIMITED")), true);
  assert.equal(isTransient(new BulkPublishError("x", 503)), true);
  assert.equal(isTransient(new TypeError("fetch failed")), true);
  assert.equal(isTransient(new BulkPublishError("x", 429, "DAILY_QUOTA_EXCEEDED")), false);
  assert.equal(isTransient(new BulkPublishError("x", 400)), false);
  assert.equal(isTransient(new RowError("bad row")), false);
});

test("channel sets are fetched only when a value is not a channel", () => {
  assert.equal(needsChannelSets(["x", "Acme Inc", "1", " "], channels), false);
  assert.equal(needsChannelSets(["x", "Launch"], channels), true);
  // An inactive channel's platform is not a match, so sets are looked at too.
  assert.equal(needsChannelSets(["instagram"], channels), true);
});

test("a passed schedule publishes now", () => {
  const now = Date.parse("2026-11-24T12:00:00Z");
  assert.equal(effectiveSchedule(null, now), null);
  assert.equal(effectiveSchedule("2026-11-24T11:59:00Z", now), null);
  assert.equal(effectiveSchedule("2026-11-24T12:01:00Z", now), "2026-11-24T12:01:00Z");
});

test("daily allowance: next check after midnight UTC", () => {
  assert.equal(nextUtcMidnight(Date.parse("2026-11-24T23:30:00Z")), "2026-11-25T00:01:00.000Z");
  assert.equal(nextUtcMidnight(Date.parse("2026-11-30T05:00:00Z")), "2026-12-01T00:01:00.000Z");
});

test("database key: new secret keys first, legacy key as fallback", () => {
  const from = (vars: Record<string, string>) => (n: string) => vars[n];
  assert.equal(serverKey(from({ SUPABASE_SECRET_KEYS: '{"default":"sb_secret_a"}', SUPABASE_SERVICE_ROLE_KEY: "legacy" })), "sb_secret_a");
  assert.equal(serverKey(from({ SUPABASE_SECRET_KEYS: '{"other":"sb_secret_b"}' })), "sb_secret_b");
  assert.equal(serverKey(from({ SUPABASE_SECRET_KEYS: "not json", SUPABASE_SERVICE_ROLE_KEY: "legacy" })), "legacy");
  assert.equal(serverKey(from({})), null);
});

test("char limits: links and mention tags count as the network counts them", () => {
  const x = [{ id: 1, platform: "x" }] as any;
  assert.equal(checkCharLimits("see https://example.com/" + "a".repeat(300), x), null);
  assert.equal(checkCharLimits("a".repeat(250) + " www.example.com/" + "b".repeat(60), x), null);
  assert.equal(checkCharLimits("a".repeat(270) + " @[Acme](facebook:page:1234567890)", x), null);
  assert.match(checkCharLimits("a".repeat(270) + " https://example.com/" + "b".repeat(60), x)!, /x allows 280 \(it counts 294, with links/);
  assert.match(checkCharLimits("a".repeat(281), x)!, /^Caption is 281 characters, over the limit: x allows 280\. /);
});
