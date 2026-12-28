import { expect, test } from "bun:test";

import { keepPlaying } from "../lib/media/keep-playing";

/** Just enough of a player: an address, a place and its events. */
class Player extends EventTarget {
  src = "";
  currentTime = 0;
  playbackRate = 1;
  error: unknown = null;
  play = async () => undefined;
  pause() {}
  load() {}
  removeAttribute() { this.src = ""; }
  async breaks() { this.dispatchEvent(new Event("error")); await Promise.resolve(); await Promise.resolve(); }
}

function start() {
  const player = new Player();
  const asked: boolean[] = [];
  const problems: string[] = [];
  const stop = keepPlaying(player as unknown as HTMLMediaElement, "direct-0", async (direct) => { asked.push(direct); return `${direct ? "direct" : "ours"}-${asked.length}`; }, (problem) => problems.push(problem));
  return { player, asked, problems, stop };
}

test("a direct address that ended is renewed at the same place, as often as it takes", async () => {
  const { player, asked, problems } = start();
  for (const at of [100, 700, 1300]) {
    player.currentTime = at;
    await player.breaks();
    player.currentTime = 0;
    player.dispatchEvent(new Event("loadedmetadata"));
    expect(player.currentTime).toBe(at);
  }
  expect([asked, problems, player.src]).toEqual([[true, true, true], [], "direct-3"]);
});

test("where direct addresses do not work, ours takes over, and only then is it given up", async () => {
  const { player, asked, problems } = start();
  await player.breaks();
  await player.breaks();
  expect([asked, player.src, problems.length]).toEqual([[true, false], "ours-2", 0]);
  await player.breaks();
  expect([asked.length, problems.length]).toEqual([2, 1]);
});
