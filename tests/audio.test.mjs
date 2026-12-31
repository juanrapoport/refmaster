import assert from "node:assert/strict";
import test from "node:test";
import { AudioComparison } from "../src/audio.ts";

function createPlayer(durations = [5, 5]) {
  const gains = [];
  const sources = [];
  const context = {
    currentTime: 1,
    destination: {},
    createGain() {
      const gain = { value: 1, setValueAtTime(value, time) { this.value = value; this.time = time; } };
      const node = { gain, connect() {} };
      gains.push(node);
      return node;
    },
    createBufferSource() {
      const source = {
        connect() {},
        disconnect() {},
        start(time, offset) { this.started = [time, offset]; },
        stop() { this.stopped = true; },
      };
      sources.push(source);
      return source;
    },
  };
  const player = new AudioComparison(context, { A: { duration: durations[0] }, B: { duration: durations[1] } });
  return { player, context, gains, sources };
}

test("switching A/B changes only their gains on the same audio clock", () => {
  const { player, context, gains, sources } = createPlayer();
  player.play();
  assert.deepEqual(sources.map((source) => source.started), [[1.02, 0], [1.02, 0]]);
  assert.deepEqual(gains.map((node) => node.gain.value), [1, 1, 0]);
  context.currentTime = 2.02;
  player.select("B");
  player.setVolume(0.4);
  assert.deepEqual(gains.map((node) => node.gain.value), [0.4, 0, 1]);
  assert.equal(gains[1].gain.time, gains[2].gain.time);
  assert.equal(player.position, 1);
  assert.equal(sources.length, 2);
  assert(sources.every((source) => !source.stopped));
});

test("pause, seek, resume and natural end preserve a common playback position", () => {
  const { player, context, sources } = createPlayer();
  player.play();
  context.currentTime = 2.02;
  player.pause();
  assert.equal(player.position, 1);
  assert(sources.every((source) => source.stopped));
  player.seek(3);
  assert.equal(player.playing, false);
  player.play();
  assert.deepEqual(sources.slice(2).map((source) => source.started), [[2.04, 3], [2.04, 3]]);
  player.seek(4);
  assert.deepEqual(sources.slice(4).map((source) => source.started), [[2.04, 4], [2.04, 4]]);
  sources.at(-1).onended();
  assert.equal(player.playing, false);
  assert.equal(player.position, 5);
  player.play();
  assert(sources.slice(6).every((source) => source.started[1] === 0));
});

test("handles empty buffers and seeks beyond the shorter version", () => {
  const empty = createPlayer([0, 0]);
  empty.player.play();
  assert.equal(empty.player.playing, false);
  assert.deepEqual(empty.sources, []);

  const { player, sources } = createPlayer([2, 3]);
  player.seek(2.5);
  player.play();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].started[1], 2.5);
  player.seek(10);
  assert.equal(player.position, 3);
  assert.equal(player.playing, false);
});
