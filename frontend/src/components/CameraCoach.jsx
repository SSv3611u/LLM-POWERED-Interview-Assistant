import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  assessPose,
  cameraCue,
  cameraTips,
  FACE_MODEL,
  MODEL,
  WASM,
} from "../cameraAnalysis.js";

const PHONE_CAMERA = /phone|android|oneplus|mobile|wireless|connected camera/i;
const LAPTOP_CAMERA = /integrated|built[ -]?in|internal|laptop|webcam|user facing|front camera/i;

const CameraCoach = forwardRef(function CameraCoach(
  { onReport, onPauseChange },
  ref,
) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const landmarkerRef = useRef(null);
  const faceDetectorRef = useRef(null);
  const timerRef = useRef(null);
  const cueStabilityRef = useRef({ text: "", count: 0 });
  const peopleStabilityRef = useRef({ multipleCount: 0, clearCount: 0 });
  const pauseLatchRef = useRef(false);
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
  const [liveCue, setLiveCue] = useState("");
  const [cameraPresence, setCameraPresence] = useState("checking");
  const [cameraDevices, setCameraDevices] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState("");
  const [finishedReport, setFinishedReport] = useState(null);

  function updatePresence(nextPresence) {
    if (nextPresence === "multiple") pauseLatchRef.current = true;
    if (nextPresence === "single" || nextPresence === "inactive")
      pauseLatchRef.current = false;
    setCameraPresence(nextPresence);
    onPauseChange?.(pauseLatchRef.current);
  }

  function finish() {
    clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    landmarkerRef.current?.close?.();
    faceDetectorRef.current?.close?.();
    landmarkerRef.current = null;
    faceDetectorRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setActive(false);
    setPreview(false);
    setLiveCue("");
    updatePresence("inactive");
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
    setFinishedReport(report.samples ? report : null);
    onReport(report.samples ? report : null);
    setMessage(
      report.samples
        ? "Camera review finished. Video was not recorded or uploaded."
        : "No clear camera samples were available. Try again with better lighting and framing.",
    );
  }

  useImperativeHandle(ref, () => ({ finish }), [onReport]);

  useEffect(
    () => () => {
      clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      landmarkerRef.current?.close?.();
      faceDetectorRef.current?.close?.();
      onPauseChange?.(false);
    },
    [onPauseChange],
  );

  async function start() {
    setBusy(true);
    setMessage("");
    setFinishedReport(null);
    try {
      if (!navigator.mediaDevices?.getUserMedia)
        throw new Error(
          "Camera access requires HTTPS and a supported browser.",
        );
      const availableCameras = (
        await navigator.mediaDevices.enumerateDevices()
      ).filter((device) => device.kind === "videoinput");
      const labelledCameras = availableCameras.filter((device) => device.label);
      const preferredCamera =
        labelledCameras.find(
          (device) => device.deviceId === selectedCameraId,
        ) ||
        labelledCameras.find((device) => LAPTOP_CAMERA.test(device.label)) ||
        labelledCameras.find((device) => !PHONE_CAMERA.test(device.label));
      let stream = await navigator.mediaDevices.getUserMedia({
        video: {
          ...(preferredCamera?.deviceId
            ? { deviceId: { exact: preferredCamera.deviceId } }
            : { facingMode: "user" }),
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      let cameras = (
        await navigator.mediaDevices.enumerateDevices()
      ).filter((device) => device.kind === "videoinput");
      const laptopCamera = cameras.find((device) =>
        LAPTOP_CAMERA.test(device.label),
      ) || cameras.find((device) => !PHONE_CAMERA.test(device.label));
      const activeDeviceId = stream.getVideoTracks()[0]?.getSettings().deviceId;
      if (
        !selectedCameraId &&
        laptopCamera?.deviceId &&
        laptopCamera.deviceId !== activeDeviceId
      ) {
        try {
          const laptopStream = await navigator.mediaDevices.getUserMedia({
            video: {
              deviceId: { exact: laptopCamera.deviceId },
              width: { ideal: 640 },
              height: { ideal: 480 },
            },
            audio: false,
          });
          stream.getTracks().forEach((track) => track.stop());
          stream = laptopStream;
          cameras = (
            await navigator.mediaDevices.enumerateDevices()
          ).filter((device) => device.kind === "videoinput");
        } catch {
          // Keep the working default camera if the preferred device is unavailable.
        }
      }
      streamRef.current = stream;
      setPreview(true);
      setCameraDevices(cameras);
      setSelectedCameraId(
        stream.getVideoTracks()[0]?.getSettings().deviceId ||
          preferredCamera?.deviceId ||
          "",
      );
      const { FaceDetector, FilesetResolver, PoseLandmarker } =
        await import("@mediapipe/tasks-vision");
      const files = await FilesetResolver.forVisionTasks(WASM);
      landmarkerRef.current = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL, delegate: "CPU" },
        runningMode: "VIDEO",
        numPoses: 2,
      });
      faceDetectorRef.current = await FaceDetector.createFromOptions(files, {
        baseOptions: { modelAssetPath: FACE_MODEL, delegate: "CPU" },
        runningMode: "VIDEO",
        minDetectionConfidence: 0.55,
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
      cueStabilityRef.current = { text: "", count: 0 };
      peopleStabilityRef.current = { multipleCount: 0, clearCount: 0 };
      updatePresence("checking");
      setLiveCue("Move slightly back so your head and both shoulders stay in the frame.");
      setActive(true);
      timerRef.current = setInterval(() => {
        if (
          !videoRef.current ||
          videoRef.current.readyState < 2 ||
          !landmarkerRef.current ||
          !faceDetectorRef.current
        )
          return;
        const timestamp = performance.now();
        const result = landmarkerRef.current.detectForVideo(
          videoRef.current,
          timestamp,
        );
        const faceResult = faceDetectorRef.current.detectForVideo(
          videoRef.current,
          timestamp,
        );
        const people = result.landmarks || [];
        const visiblePeople = Math.max(
          people.length,
          faceResult.detections?.length || 0,
        );
        if (visiblePeople > 1) {
          peopleStabilityRef.current.multipleCount++;
          peopleStabilityRef.current.clearCount = 0;
          if (peopleStabilityRef.current.multipleCount >= 2)
            updatePresence("multiple");
        } else {
          peopleStabilityRef.current.multipleCount = 0;
          peopleStabilityRef.current.clearCount++;
          if (peopleStabilityRef.current.clearCount >= 3)
            updatePresence(visiblePeople === 1 ? "single" : "unknown");
        }
        const pose = people[0];
        const sample = pose ? assessPose(pose) : { visible: false };
        const cue = cameraCue(sample);
        if (cueStabilityRef.current.text === cue) {
          cueStabilityRef.current.count++;
        } else {
          cueStabilityRef.current = { text: cue, count: 1 };
        }
        if (cueStabilityRef.current.count >= 2) setLiveCue(cue);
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

  async function changeCamera(deviceId) {
    setSelectedCameraId(deviceId);
    if (!preview || !deviceId) return;
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: { exact: deviceId },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
        audio: false,
      });
      const video = videoRef.current;
      if (video) {
        video.srcObject = nextStream;
        await video.play();
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = nextStream;
      const camera = cameraDevices.find((device) => device.deviceId === deviceId);
      setMessage(`Using ${camera?.label || "selected camera"}.`);
    } catch (error) {
      setMessage(
        error?.message || "Could not switch cameras. Check the device permission and try again.",
      );
    }
  }

  return (
    <section className="camera-coach card" aria-labelledby="camera-coach-title">
      <h3 id="camera-coach-title">Optional camera coaching</h3>
      <p className="hint">
        Check your framing, upright posture, shoulder level and whether you face
        the camera during practice. It can also flag when another person appears
        in frame. These are practice cues, not a personality or hiring score.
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
      {active && (
        <div className="camera-live-cue" role="status" aria-live="polite">
          <strong>Live coaching</strong>
          <p>{liveCue || "Checking your framing…"}</p>
        </div>
      )}
      {active && cameraPresence === "multiple" && (
        <div className="camera-presence-warning" role="status" aria-live="polite">
          <strong>Additional person detected</strong>
          <p>
            More than one person appears to be in view. The interview is paused.
            For solo practice, ask others to leave the camera frame. Pose
            and face detection can miss or misidentify people.
          </p>
        </div>
      )}
      {active && cameraPresence === "unknown" && pauseLatchRef.current && (
        <div className="camera-presence-warning" role="status" aria-live="polite">
          <strong>Interview paused</strong>
          <p>
            The camera cannot confirm that only one person is in view. Adjust
            your framing so you are clearly visible to resume.
          </p>
        </div>
      )}
      {active && cameraPresence === "single" && (
        <p className="camera-presence-ok" role="status">
          One person detected in frame.
        </p>
      )}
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
          <button
            type="button"
            className="ghost"
            onClick={finish}
            disabled={pauseLatchRef.current && cameraPresence !== "single"}
          >
            Stop camera coaching
          </button>
        )}
        {active && cameraDevices.length > 1 && (
          <label className="camera-source">
            Camera source
            <select
              value={selectedCameraId}
              onChange={(event) => changeCamera(event.target.value)}
              aria-label="Camera source"
            >
              {cameraDevices.map((camera, index) => (
                <option key={camera.deviceId} value={camera.deviceId}>
                  {camera.label || `Camera ${index + 1}`}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {message && (
        <p className="hint" role="status">
          {message}
        </p>
      )}
      {finishedReport && (
        <section className="camera-finished-report" aria-live="polite">
          <h4>Camera practice report</h4>
          <div className="rubric-grid">
            {[
              ["In frame", finishedReport.visiblePercent],
              ["Centered", finishedReport.centeredPercent],
              ["Upright posture", finishedReport.uprightPercent],
              ["Shoulders level", finishedReport.levelShouldersPercent],
              ["Facing camera", finishedReport.facingCameraPercent],
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>{value == null ? "Not enough data" : `${value}%`}</strong>
              </div>
            ))}
          </div>
          <ul>
            {cameraTips(finishedReport).map((tip) => (
              <li key={tip}>{tip}</li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
});

export default CameraCoach;
