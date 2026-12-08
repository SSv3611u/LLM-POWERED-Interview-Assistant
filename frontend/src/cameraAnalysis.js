import { useEffect, useRef, useState } from "react";

const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm";
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite";
const point = (landmarks, index) => landmarks[index];

function assessPose(landmarks) {
  const nose = point(landmarks, 0);
  const leftShoulder = point(landmarks, 11);
  const rightShoulder = point(landmarks, 12);
  const leftEar = point(landmarks, 7);
  const rightEar = point(landmarks, 8);
  const visible = [nose, leftShoulder, rightShoulder].every(
    (p) => p && (p.visibility ?? 1) > 0.55,
  );
  if (!visible) return { visible: false };
  const shoulderCenter = (leftShoulder.x + rightShoulder.x) / 2;
  const shoulderWidth = Math.abs(leftShoulder.x - rightShoulder.x);
  const shoulderTilt = Math.abs(leftShoulder.y - rightShoulder.y);
  const earCenter = leftEar && rightEar ? (leftEar.x + rightEar.x) / 2 : nose.x;
  const faceTurn =
    leftEar && rightEar
      ? Math.abs(nose.x - earCenter) /
        Math.max(0.02, Math.abs(leftEar.x - rightEar.x))
      : 0;
  return {
    visible: true,
    centered:
      nose.x > 0.23 &&
      nose.x < 0.77 &&
      Math.abs(nose.x - shoulderCenter) < 0.15,
    shouldersLevel: shoulderTilt < 0.055,
    upright: nose.y < leftShoulder.y - 0.13 && shoulderWidth > 0.1,
    facingCamera: faceTurn < 0.42,
    headY: nose.y,
    headX: nose.x,
  };
}

function cameraCue(sample) {
  if (!sample?.visible)
    return "Move slightly back so your head and both shoulders stay in frame; add front lighting if needed.";
  if (!sample.centered)
    return "Recenter yourself in the frame, with the camera close to eye level.";
  if (!sample.upright)
    return "Sit comfortably upright and keep your shoulders relaxed.";
  if (!sample.shouldersLevel)
    return "Relax your shoulders and keep them level; adjust the camera if it is tilted.";
  if (!sample.facingCamera)
    return "Turn toward the camera while speaking; place notes near the lens if helpful.";
  return "Good framing. Keep a relaxed posture and use natural gestures.";
}

function cameraTips(report) {
  if (!report?.samples || !report.visiblePercent)
    return [
      "Camera review had too few clear samples. Try brighter front lighting and keep your head and shoulders in frame.",
    ];
  const tips = [];
  if (report.centeredPercent < 75)
    tips.push(
      "Position the camera at eye level and keep your face near the center of the frame.",
    );
  if (report.uprightPercent < 75)
    tips.push(
      "Sit comfortably upright with your shoulders relaxed and the camera showing your upper body.",
    );
  if (report.levelShouldersPercent < 75)
    tips.push(
      "Check that your camera and chair are level. Let both shoulders stay relaxed.",
    );
  if (report.facingCameraPercent < 70)
    tips.push(
      "Place your answer notes near the camera and look toward the lens when making key points.",
    );
  if (report.visiblePercent < 75)
    tips.push(
      "Improve front lighting and adjust the distance so your head and shoulders remain visible.",
    );
  if (!tips.length)
    tips.push(
      "Your framing and visible posture stayed consistent. Keep your notes near the camera and pause briefly before answering.",
    );
  return tips;
}

export { assessPose, cameraCue, cameraTips, FACE_MODEL, MODEL, WASM };
