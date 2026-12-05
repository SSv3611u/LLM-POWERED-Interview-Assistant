import { useEffect, useRef, useState } from "react";
import { assessPose, MODEL, WASM } from "../cameraAnalysis.js";

function CameraCoach({ onReport }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const landmarkerRef = useRef(null);
  const timerRef = useRef(null);
  const countersRef = useRef({
    frames: 0,
    visible: 0,
    centered: 0,
    shouldersLevel: 0,
    upright: 0,
    facingCamera: 0,
    positions: [],
  });
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState(false);

  function finish() {
    clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
    setPreview(false);
    const c = countersRef.current;
    const rate = (key) =>
      c.visible ? Math.round((c[key] * 100) / c.visible) : null;
    const report = {
      samples: c.frames,
      visiblePercent: rate("visible"),
      centeredPercent: rate("centered"),
      levelShouldersPercent: rate("shouldersLevel"),
      uprightPercent: rate("upright"),
      facingCameraPercent: rate("facingCamera"),
    };
    onReport(report.samples ? report : null);
    setMessage(
      report.samples
        ? "Camera review finished. Video was not recorded or uploaded."
        : "No clear camera samples were available. Try again with better lighting and framing.",
    );
  }

  useEffect(
    () => () => {
      clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      landmarkerRef.current?.close?.();
    },
    [],
  );

  async function start() {
    setBusy(true);
    setMessage("");
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error(
          "Camera access requires HTTPS and a supported browser.",
        );
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setPreview(true);
      const { FilesetResolver, PoseLandmarker } =
        await import("@mediapipe/tasks-vision");
      const files = await FilesetResolver.forVisionTasks(WASM);
      landmarkerRef.current = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL, delegate: "CPU" },
        runningMode: "VIDEO",
        numPoses: 1,
      });
      const video = videoRef.current;
      video.srcObject = stream;
      await video.play();
      countersRef.current = {
        frames: 0,
        visible: 0,
        centered: 0,
        shouldersLevel: 0,
        upright: 0,
        facingCamera: 0,
        positions: [],
      };
      setActive(true);
      timerRef.current = setInterval(() => {
        if (
          !videoRef.current ||
          videoRef.current.readyState < 2 ||
          !landmarkerRef.current
        )
          return;
        const result = landmarkerRef.current.detectForVideo(
          videoRef.current,
          performance.now(),
        );
        const pose = result.landmarks?.[0];
        if (!pose) {
          countersRef.current.frames++;
          return;
        }
        const sample = assessPose(pose);
        const c = countersRef.current;
        c.frames++;
        if (!sample.visible) return;
        c.visible++;
        if (sample.centered) c.centered++;
        if (sample.shouldersLevel) c.shouldersLevel++;
        if (sample.upright) c.upright++;
        if (sample.facingCamera) c.facingCamera++;
        c.positions.push([sample.headX, sample.headY]);
        if (c.positions.length > 120) c.positions.shift();
      }, 500);
    } catch (error) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setPreview(false);
      setMessage(
        error.name === "NotAllowedError"
          ? "Your browser is blocking camera access for this site. In Brave, open the site controls beside the address bar, set Camera to Allow, then select Start camera coaching again. You can also continue without camera coaching."
          : error.message ||
              "Camera coaching could not start. You can continue without it.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="camera-coach card" aria-labelledby="camera-coach-title">
      <h3 id="camera-coach-title">Optional camera coaching</h3>
      <p className="hint">
        Check your framing, upright posture, shoulder level and whether you face
        the camera during practice. This gives practice cues, not a personality
        or hiring score.
      </p>
      <p className="hint">
        Analysis runs in this browser. Video is not recorded, saved or uploaded.
        Your browser will ask before camera access starts.
      </p>
      <video
        ref={videoRef}
        className="camera-preview"
        muted
        playsInline
        hidden={!preview}
        aria-label="Local camera preview"
      />
      <div className="actions-row">
        {!active ? (
          <button
            type="button"
            className="ghost"
            disabled={busy}
            onClick={start}
          >
            {busy ? "Preparing camera…" : "Start camera coaching"}
          </button>
        ) : (
          <button type="button" className="ghost" onClick={finish}>
            Stop camera coaching
          </button>
        )}
      </div>
      {message && (
        <p className="hint" role="status">
          {message}
        </p>
      )}
    </section>
  );
}

export default CameraCoach;
