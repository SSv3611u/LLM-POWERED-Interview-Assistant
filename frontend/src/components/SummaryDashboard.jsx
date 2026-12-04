import { useState } from "react";
import { cameraTips as makeTips } from "../cameraAnalysis.js";

export default function SummaryDashboard({
  summary,
  questions,
  onRestart,
  onReview,
  practiceMode,
  difficulty,
  cameraReport,
}) {
  const questionById = Object.fromEntries(questions.map((q) => [q.id, q]));

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [cameraTips, setCameraTips] = useState([]);

  async function exportPdf() {
    setExporting(true);
    setExportError("");
    try {
      const { downloadReport } = await import("../sessionReport.js");
      await downloadReport(
        summary,
        questions,
        practiceMode,
        difficulty,
        cameraReport,
        cameraTips,
      );
    } catch {
      setExportError("Could not create the PDF. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="card">
      <div className="summary-row">
        <span>Average score</span>
      </div>
      <div className="summary-avg">
        {summary.averageScore.toFixed(1)}
        <span style={{ fontSize: 20 }}>/10</span>
      </div>
      <div className="hint" style={{ marginBottom: 24 }}>
        {summary.questionsAnswered} of {summary.totalQuestions} questions
        answered — {summary.targetRole}
      </div>
      <div className="hint">
        Self-ratings are useful for reflection, but they are not independent
        expert reviews.
      </div>
      <div className="hint">
        {practiceMode} mode · {difficulty} difficulty
      </div>

      {cameraReport && (
        <section className="feedback-panel" aria-labelledby="camera-results">
          <h3 id="camera-results">Camera practice review</h3>
          <p className="hint">
            Observed cues only. This is for personal practice and does not
            measure confidence, honesty, emotion, or interview suitability.
          </p>
          <div className="rubric-grid">
            {[
              ["In frame", cameraReport.visiblePercent],
              ["Centered", cameraReport.centeredPercent],
              ["Upright posture", cameraReport.uprightPercent],
              ["Shoulders level", cameraReport.levelShouldersPercent],
              ["Facing camera", cameraReport.facingCameraPercent],
            ].map(([label, value]) => (
              <div key={label}>
                <span>{label}</span>
                <strong>
                  {value == null ? "Not enough data" : value + "%"}
                </strong>
              </div>
            ))}
          </div>
          <h4>Practice suggestions</h4>
          {cameraTips.length ? (
            <ul>
              {cameraTips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          ) : (
            <p className="hint">
              Choose “Create camera coaching tips” to add suggestions to your
              report.
            </p>
          )}
          <button
            type="button"
            className="link-button"
            onClick={async () => {
              setCameraTips(makeTips(cameraReport));
            }}
          >
            Create camera coaching tips
          </button>
        </section>
      )}
      {!cameraReport && (
        <p className="hint">Camera coaching was not used for this interview.</p>
      )}

      {summary.feedbackList.map((f) => (
        <div key={f.questionId} className="feedback-panel">
          <div className="category-tag">
            {questionById[f.questionId]?.category}
          </div>
          <div className="question-text" style={{ fontSize: 15 }}>
            {questionById[f.questionId]?.questionText}
          </div>
          <div className="score-badge">{f.score} / 10</div>
          <div className="rubric-grid">
            {Object.entries(f.rubric || {}).map(([name, score]) => (
              <div key={name}>
                <span>{name}</span>
                <strong>{score}/10</strong>
              </div>
            ))}
          </div>
          <div className="feedback-text">{f.feedback}</div>
          <div className="ideal-points">{f.idealAnswerPoints}</div>
          {onReview && (
            <button
              className="link-button"
              onClick={() => onReview(f.questionId)}
            >
              Record self-assessment
            </button>
          )}
        </div>
      ))}

      <div className="feedback-panel">
        <h3>Skill-gap analysis</h3>
        {summary.skillGaps.map((gap) => (
          <div className="gap-row" key={gap.skill}>
            <div>
              <strong>{gap.skill}</strong>
              <span>{gap.recommendation}</span>
            </div>
            <b className={`priority ${gap.priority.toLowerCase()}`}>
              {gap.averageScore}/10 · {gap.priority}
            </b>
          </div>
        ))}
      </div>
      <div className="feedback-panel">
        <h3>Practice plan</h3>
        <ol>
          {summary.practicePlan.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      </div>

      <div className="actions-row">
        <button className="ghost" disabled={exporting} onClick={exportPdf}>
          {exporting ? "Preparing PDF..." : "Download PDF report"}
        </button>
        {exportError && <span role="alert">{exportError}</span>}
        <button className="ghost" onClick={onRestart}>
          Start a new session
        </button>
      </div>
    </div>
  );
}
