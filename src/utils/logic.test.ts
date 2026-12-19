import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PRINTS,
  SHEET_W,
  SHEET_H,
  getPrintCrop,
  getWebGLUVTransform,
  getDomCropStyle,
  getCollectionPrints,
} from '../data/prints';
import {
  ROOM_R,
  ROOM_RIN,
  PRINT_Y,
  BASE_WALK_OFFSET,
  STEP_RAD,
  getWalkPose,
  getFocusPose,
  nearestAngle,
  snapNextTarget,
  interpolateFocusPose,
  smoothWalkStep,
  computeCameraVectors,
  buildAllPrintSlots,
  findNearestOuterSlot,
  easeOutExpo,
} from '../scene/cameraMath';
import {
  addBagItem,
  updateBagQty,
  removeBagItem,
  getBagCount,
  getBagSubtotal,
} from './bag';

test('catalog contains 9 prints with exact descriptions and prices', () => {
  assert.equal(PRINTS.length, 9);
  assert.equal(PRINTS[0].title, 'Midnight Silk');
  assert.equal(PRINTS[0].artist, 'Céleste Moreau');
  assert.equal(PRINTS[0].price, 65);
  assert.ok(
    PRINTS[0].description.endsWith(
      ', sketched in loose couture gouache. Printed on archival paper with a soft matte finish.',
    ),
  );
  assert.equal(PRINTS[8].title, 'Last Dance');
  assert.equal(PRINTS[8].price, 60);
});

test('sheet crop math insets cells by 6px and computes WebGL UV & DOM CSS', () => {
  const crop0 = getPrintCrop(0);
  assert.deepEqual(crop0, { x: 6, y: 6, w: 558, h: 755 });

  const crop4 = getPrintCrop(4); // col 1 (587..1157), row 1 (781..1548)
  assert.deepEqual(crop4, { x: 593, y: 787, w: 558, h: 755 });

  const crop8 = getPrintCrop(8); // col 2 (1173..1743), row 2 (1562..2335)
  assert.deepEqual(crop8, { x: 1179, y: 1568, w: 558, h: 761 });

  const uv0 = getWebGLUVTransform(0);
  assert.ok(Math.abs(uv0.repeatX - 558 / SHEET_W) < 1e-9);
  assert.ok(Math.abs(uv0.repeatY - 755 / SHEET_H) < 1e-9);
  assert.ok(Math.abs(uv0.offsetX - 6 / SHEET_W) < 1e-9);
  assert.ok(Math.abs(uv0.offsetY - (1 - (6 + 755) / SHEET_H)) < 1e-9);

  const dom0 = getDomCropStyle(0, 558, 755);
  assert.equal(dom0.backgroundSize, `${SHEET_W.toFixed(3)}px ${SHEET_H.toFixed(3)}px`);
  assert.equal(dom0.backgroundPosition, '-6.000px -6.000px');
});

test('collection row returns current print plus next three wrapping around', () => {
  const col7 = getCollectionPrints(7);
  assert.deepEqual(
    col7.map((p) => p.id),
    [7, 8, 0, 1],
  );
});

test('camera pose math matches desktop and portrait focus specifications', () => {
  const walkDesktop = getWalkPose(BASE_WALK_OFFSET, false);
  assert.deepEqual(walkDesktop, {
    th: 0.14,
    r: 15.6,
    yaw: -0.3,
    y: 1.92,
    pitch: -0.12,
  });

  const focusOuter = getFocusPose(0, 'outer', false);
  assert.equal(focusOuter.r, ROOM_R - 4.26);
  assert.equal(focusOuter.yaw, Math.PI / 2);
  assert.ok(Math.abs(focusOuter.y - (PRINT_Y - 0.52)) < 1e-9);

  const focusInnerPortrait = getFocusPose(0, 'inner', true);
  assert.equal(focusInnerPortrait.r, ROOM_RIN + 5.2);
  assert.equal(focusInnerPortrait.yaw, -Math.PI / 2);
  assert.ok(Math.abs(focusInnerPortrait.y - (PRINT_Y - 1.05)) < 1e-9);

  // Outward focus at th=0 should look toward +X (outer wall)
  const vecs = computeCameraVectors(focusOuter);
  assert.ok(Math.abs(vecs.position[0] - (ROOM_R - 4.26)) < 1e-9);
  assert.ok(vecs.lookAt[0] > vecs.position[0]);
});

test('angle wrapping, snapping, smoothing, and interpolation behave accurately', () => {
  // Nearest copy of 0.1 rad when currentTh is 2*PI - 0.1 should be 2*PI + 0.1
  const wrapped = nearestAngle(Math.PI * 2 - 0.1, 0.1);
  assert.ok(Math.abs(wrapped - (Math.PI * 2 + 0.1)) < 1e-9);

  // Next slot walks forward (decreases th by STEP_RAD)
  const next = snapNextTarget(BASE_WALK_OFFSET, 1, BASE_WALK_OFFSET);
  assert.ok(Math.abs(next - (BASE_WALK_OFFSET - STEP_RAD)) < 1e-9);

  // Prev slot walks backward (increases th by STEP_RAD)
  const prev = snapNextTarget(BASE_WALK_OFFSET, -1, BASE_WALK_OFFSET);
  assert.ok(Math.abs(prev - (BASE_WALK_OFFSET + STEP_RAD)) < 1e-9);

  // Reduced motion snaps immediately
  assert.equal(smoothWalkStep(0, 1, 0.016, true), 1);
  // Normal motion glides fractionally
  const step = smoothWalkStep(0, 1, 0.36, false);
  assert.ok(Math.abs(step - (1 - Math.exp(-1))) < 1e-9);

  // Focus glide interpolation: th leads (quartic), yaw lags (quadratic)
  const mid = interpolateFocusPose(
    { th: 0, r: 15, yaw: 0, y: 1.9, pitch: -0.1 },
    { th: 1, r: 14, yaw: 1, y: 1.4, pitch: 0 },
    0.5,
  );
  assert.ok(mid.th > mid.yaw);
  assert.equal(easeOutExpo(1), 1);
});

test('room slot counts and nearest outer slot lookup are exact', () => {
  const slots = buildAllPrintSlots();
  assert.equal(slots.length, 60); // 36 outer + 24 inner
  const outer = slots.filter((s) => s.wall === 'outer');
  const inner = slots.filter((s) => s.wall === 'inner');
  assert.equal(outer.length, 36);
  assert.equal(inner.length, 24);
  assert.equal(inner[0].printIndex, 4);

  const nearest = findNearestOuterSlot(slots, 0, Math.PI * 0.52);
  assert.equal(nearest.wall, 'outer');
  assert.equal(nearest.slotIndex, 9); // s=9 is at PI/2
});

test('bag state merges duplicates, clamps 1-9, removes items, and computes totals', () => {
  const r1 = addBagItem(
    [],
    {
      printId: 0, // $65
      size: '16.5 × 23.4" (A2)',
      paper: 'Art Paper',
      signature: 'Unsigned',
      frame: 'Unframed',
      qty: 2,
    },
    1000,
  );
  assert.equal(r1.isNew, true);
  assert.equal(getBagCount(r1.items), 2);
  assert.equal(getBagSubtotal(r1.items), 130);

  // Merging identical line increments qty and clamps at 9
  const r2 = addBagItem(
    r1.items,
    {
      printId: 0,
      size: '16.5 × 23.4" (A2)',
      paper: 'Art Paper',
      signature: 'Unsigned',
      frame: 'Unframed',
      qty: 8,
    },
    2000,
  );
  assert.equal(r2.isNew, false);
  assert.equal(r2.items.length, 1);
  assert.equal(r2.items[0].qty, 9);

  // Update qty clamps at min 1
  const dec = updateBagQty(r2.items, r2.addedKey, -20);
  assert.equal(dec[0].qty, 1);

  // Remove item empties bag
  const empty = removeBagItem(dec, r2.addedKey);
  assert.equal(empty.length, 0);
  assert.equal(getBagSubtotal(empty), 0);
});
