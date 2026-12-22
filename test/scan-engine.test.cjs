const test = require('node:test');
const assert = require('node:assert/strict');
const { scanGate, cropForFrame, createDecoder } = require('../admin/scan-engine.js');

test('held and alternating labels are only added again after the frame clears', () => {
  const gate = scanGate();
  assert.equal(gate('A', 0), true);
  assert.equal(gate('A', 1000), false);
  assert.equal(gate('B', 1100), true);
  assert.equal(gate('A', 1220), false);
  gate('', 1400);
  gate('', 1500);
  assert.equal(gate('A', 1550), false);
  gate('', 1700);
  gate('', 1850);
  gate('', 2050);
  assert.equal(gate('A', 2100), true);
});

test('crop maps an on-screen frame through the center crop of a landscape camera', () => {
  const preview = { left: 12, top: 60, width: 360, height: 480 };
  const frame = { left: 42, top: 120, right: 342, bottom: 480 };
  const crop = cropForFrame(1280, 720, preview, frame);
  assert.equal(crop.top, 90);
  assert.equal(crop.height, 540);
  assert.ok(Math.abs(crop.left - 415) <= 1);
  assert.ok(Math.abs(crop.width - 450) <= 1);
});

test('native results favor the center and fall back without reporting skipped frames as misses', async () => {
  const canvas = { width: 200, height: 100 };
  let readings = [
    { rawValue: 'EDGE', boundingBox: { x: 0, y: 0, width: 30, height: 30 } },
    { rawValue: 'CENTER', boundingBox: { x: 85, y: 39, width: 30, height: 25 } }
  ];
  let fallbackLoads = 0;
  class Detector {
    static async getSupportedFormats() { return ['qr_code', 'code_128', 'ean_13', 'ean_8', 'upc_a']; }
    async detect() { return readings; }
  }
  const decode = await createDecoder(async () => {
    fallbackLoads++;
    return { decodeFromCanvas: () => ({ getText: () => 'JS' }) };
  }, Detector);
  assert.equal(await decode(canvas), 'CENTER');
  assert.equal(fallbackLoads, 0);
  readings = [];
  for (let i = 0; i < 3; i++) assert.equal(await decode(canvas), undefined);
  assert.equal(await decode(canvas), 'JS');
  assert.equal(fallbackLoads, 1);
});

test('the compatibility reader tolerates empty frames and surfaces unexpected failure', async () => {
  let error = { getKind: () => 'NotFoundException' };
  const decode = await createDecoder(async () => ({ decodeFromCanvas() { throw error; } }), null);
  assert.equal(await decode({}), '');
  error = new Error('Camera decoder unavailable');
  await assert.rejects(decode({}), /Camera decoder unavailable/);
});
