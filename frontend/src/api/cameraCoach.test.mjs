import test from "node:test";
import assert from "node:assert/strict";
import { assessPose, cameraCue, cameraTips } from "../cameraAnalysis.js";

const pose = Array.from({ length: 33 }, () => ({
  x: 0.5,
  y: 0.5,
  visibility: 1,
}));
pose[0] = { x: 0.5, y: 0.25, visibility: 1 };
pose[11] = { x: 0.4, y: 0.55, visibility: 1 };
pose[12] = { x: 0.6, y: 0.55, visibility: 1 };
pose[7] = { x: 0.43, y: 0.3, visibility: 1 };
pose[8] = { x: 0.57, y: 0.3, visibility: 1 };

test("assesses centered upright neutral pose from landmarks", () => {
  const report = assessPose(pose);
  assert.equal(report.visible, true);
  assert.equal(report.centered, true);
  assert.equal(report.upright, true);
  assert.equal(report.shouldersLevel, true);
  assert.equal(report.facingCamera, true);
});
test("avoids drawing conclusions when the subject is not visible", () => {
  assert.equal(assessPose([]).visible, false);
});
test("gives live camera cues for visible posture conditions", () => {
  assert.match(cameraCue({ visible: false }), /head and both shoulders/);
  assert.match(
    cameraCue({ visible: true, centered: true, upright: false }),
    /comfortably upright/,
  );
  assert.match(
    cameraCue({
      visible: true,
      centered: true,
      upright: true,
      shouldersLevel: false,
    }),
    /shoulders/,
  );
  assert.match(
    cameraCue({
      visible: true,
      centered: true,
      upright: true,
      shouldersLevel: true,
      facingCamera: true,
    }),
    /natural gestures/,
  );
});
test("returns actionable coaching from observable metrics only", () => {
  const tips = cameraTips({
    samples: 24,
    visiblePercent: 100,
    centeredPercent: 20,
    uprightPercent: 20,
    levelShouldersPercent: 20,
    facingCameraPercent: 20,
  });
  assert(tips.some((t) => t.includes("eye level")));
  assert(tips.some((t) => t.includes("shoulders")));
  assert(tips.some((t) => t.includes("notes near the camera")));
  assert.equal(
    cameraTips({ samples: 0, visiblePercent: null })[0].includes("lighting"),
    true,
  );
});
