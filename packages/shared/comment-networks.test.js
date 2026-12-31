// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import test from "node:test";
import { COMMENT_MODES, COMMENT_NETWORKS, READY_COMMENT_MODES, parsePostUrl } from "./comment-networks.js";

test("every network starts on copy and offers opt-in browserAuto but Reddit, by hand only; LinkedIn refuses API and prepared browser modes", () => {
  for (const [id, network] of Object.entries(COMMENT_NETWORKS)) {
    assert.equal(network.modes[0], "copy", id);
    assert.equal(network.modes.includes("browserAuto"), id !== "reddit", id);
    assert.ok(network.modes.every((mode) => COMMENT_MODES.includes(mode)), id);
  }
  assert.deepEqual(COMMENT_NETWORKS.linkedin.modes, ["copy", "browserAuto"]);
  assert.deepEqual(COMMENT_NETWORKS.reddit.modes, ["copy"]);
  assert.deepEqual(Object.keys(COMMENT_NETWORKS).filter((id) => COMMENT_NETWORKS[id].modes.includes("auto")), ["youtube"]);
  assert.deepEqual(READY_COMMENT_MODES, ["copy", "tap", "auto", "browser", "browserAuto"]);
});

test("one post has one key, whatever the form of its address", () => {
  const same = [
    ["youtube", "dQw4w9WgXcQ", ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s", "https://youtu.be/dQw4w9WgXcQ?si=abc", "https://m.youtube.com/shorts/dQw4w9WgXcQ"]],
    ["x", "1234567890", ["https://x.com/ana/status/1234567890?s=20", "https://twitter.com/ana/status/1234567890/photo/1"]],
    ["threads", "DAbc_1", ["https://www.threads.net/@ana/post/DAbc_1", "https://www.threads.com/@ana/post/DAbc_1?xmt=1"]],
    ["instagram", "Cx-1", ["https://www.instagram.com/p/Cx-1/", "https://www.instagram.com/ana/reel/Cx-1/?igsh=1"]],
    ["facebook", "778899", ["https://www.facebook.com/ana/posts/778899", "https://www.facebook.com/permalink.php?story_fbid=778899&id=12"]],
    ["tiktok", "7412", ["https://www.tiktok.com/@ana/video/7412?lang=en"]],
    ["linkedin", "7270000000000000001", ["https://www.linkedin.com/feed/update/urn:li:activity:7270000000000000001/", "https://www.linkedin.com/posts/ana_agents-activity-7270000000000000001-AbCd"]],
    ["reddit", "1abcde", ["https://www.reddit.com/r/SelfHosted/comments/1abcde/some_title/", "https://old.reddit.com/r/selfhosted/comments/1abcde"]],
  ];
  for (const [network, key, urls] of same) for (const url of urls) assert.equal(parsePostUrl(network, url)?.key, key, url);
  assert.equal(parsePostUrl("reddit", same[7][2][0]).community, "selfhosted");
  assert.equal(parsePostUrl("x", "https://x.com/ana/status/1?utm_source=a#b").url, "https://x.com/ana/status/1");
  assert.equal(parsePostUrl("facebook", same[4][2][1]).url, "https://www.facebook.com/permalink.php?story_fbid=778899&id=12");
});

test("an address that is not one post of that network is refused", () => {
  for (const [network, url] of [
    ["youtube", "http://www.youtube.com/watch?v=dQw4w9WgXcQ"], ["youtube", "https://www.youtube.com/@channel"], ["youtube", "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ"],
    ["x", "https://notx.com/ana/status/1"], ["x", "https://x.com@evil.example/ana/status/1"], ["x", "https://x.com:8443/ana/status/1"], ["reddit", "https://www.reddit.com/r/selfhosted/"],
    ["youtube", "javascript:alert(1)"], ["youtube", "nonsense"], ["youtube", ""], ["constructor", "https://x.com/a/status/1"],
  ]) assert.equal(parsePostUrl(network, url), null, url);
});
