import { useEffect, useRef, useState } from "react";
import AuthForm from "./components/AuthForm.jsx";
import SetupForm from "./components/SetupForm.jsx";
import ProgressRail from "./components/ProgressRail.jsx";
import QuestionCard from "./components/QuestionCard.jsx";
import CameraCoach from "./components/CameraCoach.jsx";
import SummaryDashboard from "./components/SummaryDashboard.jsx";
import ProfilePanel from "./components/ProfilePanel.jsx";
import {
  createSession,
  getIdentity,
  getState,
  submitAnswer,
  getSummary,
  getHistory,
  getEvaluationDashboard,
  getProfile,
  updateProfile,
  login,
  logout as logoutRequest,
  saveHumanReview,
} from "./api/interviewApi.js";

export default function App() {
  const [stage, setStage] = useState("checking");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [name, setName] = useState("");
  const [sessionId, setSessionId] = useState(
    () =>
      Number(new URLSearchParams(window.location.search).get("session")) ||
      null,
  );
  const [questions, setQuestions] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [feedbackByQuestion, setFeedbackByQuestion] = useState({});
  const [summary, setSummary] = useState(null);
  const [cameraReport, setCameraReport] = useState(null);
  const [cameraPaused, setCameraPaused] = useState(false);
  const [history, setHistory] = useState([]);
  const [evaluation, setEvaluation] = useState(null);
  const [profile, setProfile] = useState(null);
  const [draftAnswers, setDraftAnswers] = useState({});
  const [sessionSettings, setSessionSettings] = useState({
    practiceMode: "Mixed",
    difficulty: "Adaptive",
  });
  const revision = useRef(0);
  const cameraCoachRef = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [progressError, setProgressError] = useState("");
  const [progressLoading, setProgressLoading] = useState(true);

  async function loadWorkspace() {
    const current = ++revision.current;
    setProgressLoading(true);
    setProgressError("");
    const [h, e] = await Promise.allSettled([
      getHistory(),
      getEvaluationDashboard(),
    ]);
    if (current !== revision.current) return;
    if (h.status === "fulfilled") setHistory(h.value);
    if (e.status === "fulfilled") setEvaluation(e.value);
    if (h.status === "rejected" || e.status === "rejected")
      setProgressError("Some progress data could not be loaded.");
    setProgressLoading(false);
  }

  async function showMore() {
    setLoading(true);
    try {
      const page = await getHistory(history.length);
      setHistory((previous) => [...previous, ...page]);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function openProfile() {
    setLoading(true);
    setError(null);
    try {
      setProfile(await getProfile());
      setStage("profile");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function restoreSession(id) {
    const state = await getState(id);
    setSessionId(id);
    setQuestions(state.questions);
    setFeedbackByQuestion(
      Object.fromEntries(
        state.summary.feedbackList.map((f) => [f.questionId, f]),
      ),
    );
    try {
      setDraftAnswers(
        JSON.parse(localStorage.getItem(`interview_drafts_${id}`) || "{}") ||
          {},
      );
    } catch {
      setDraftAnswers({});
    }
    setSessionSettings({
      practiceMode: state.practiceMode,
      difficulty: state.difficulty,
    });
    if (state.currentQuestionId == null) {
      setSummary(state.summary);
      setStage("summary");
    } else {
      setCurrentIndex(
        Math.max(
          0,
          state.questions.findIndex((q) => q.id === state.currentQuestionId),
        ),
      );
      setStage("interview");
    }
  }

  function exitInterview() {
    window.history.replaceState({}, "", window.location.pathname);
    setSessionId(null);
    setStage("setup");
    loadWorkspace();
  }

  async function enterWorkspace(identity) {
    setName(identity.name);
    const saved = Number(
      new URLSearchParams(window.location.search).get("session"),
    );
    if (saved) {
      setStage("restoring");
      try {
        await restoreSession(saved);
      } catch (e) {
        setError(e.message);
        exitInterview();
      }
    } else {
      setStage("setup");
      loadWorkspace();
    }
  }

  useEffect(() => {
    localStorage.removeItem("interview_token");
    let active = true;
    getIdentity()
      .then((identity) => {
        if (active) enterWorkspace(identity);
      })
      .catch((e) => {
        if (!active) return;
        if (e.status === 401) setStage("auth");
        else {
          setError(e.message);
          setStage("unavailable");
        }
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  async function handleAuth(values) {
    setError(null);
    await enterWorkspace(await login(values));
  }
  async function handleStart(values) {
    setLoading(true);
    setError(null);
    try {
      const response = await createSession(values);
      const qs = [response.firstQuestion];
      setSessionId(response.sessionId);
      window.history.replaceState({}, "", `?session=${response.sessionId}`);
      setQuestions(qs);
      setCurrentIndex(0);
      setFeedbackByQuestion({});
      setDraftAnswers({});
      setSummary(null);
      setCameraReport(null);
      setSessionSettings({
        practiceMode: values.practiceMode,
        difficulty: values.difficulty,
      });
      setStage("interview");
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  async function handleResume(item) {
    setLoading(true);
    setError(null);
    try {
      await restoreSession(item.sessionId);
      window.history.replaceState({}, "", `?session=${item.sessionId}`);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  async function handleSubmitAnswer(answerText) {
    if (cameraPaused) return;
    setLoading(true);
    setError(null);
    try {
      const question = questions[currentIndex];
      const feedback = await submitAnswer(sessionId, question.id, answerText);
      setFeedbackByQuestion((prev) => ({ ...prev, [question.id]: feedback }));
      setDraftAnswers((prev) => {
        const updated = { ...prev, [question.id]: "" };
        localStorage.setItem(
          `interview_drafts_${sessionId}`,
          JSON.stringify(updated),
        );
        return updated;
      });
      if (feedback.nextQuestion)
        setQuestions((prev) => [...prev, feedback.nextQuestion]);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  async function handleNext() {
    if (cameraPaused) return;
    const isLast =
      currentIndex === questions.length - 1 &&
      !feedbackByQuestion[questions[currentIndex]?.id]?.nextQuestion;
    if (isLast) {
      cameraCoachRef.current?.finish();
      setLoading(true);
      try {
        const s = await getSummary(sessionId);
        setSummary(s);
        setStage("summary");
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
      }
    } else setCurrentIndex((i) => i + 1);
  }
  function handleRestart() {
    if (sessionId) localStorage.removeItem(`interview_drafts_${sessionId}`);
    exitInterview();
    setQuestions([]);
    setCurrentIndex(0);
    setFeedbackByQuestion({});
    setDraftAnswers({});
    setSummary(null);
    setCameraReport(null);
    setError(null);
  }
  async function handleReview(questionId) {
    const feedback = summary.feedbackList.find(
      (item) => item.questionId === questionId,
    );
    const raw = window.prompt("Your self-assessment score (0–10)");
    if (raw === null) return;
    const score = Number(raw);
    if (!Number.isInteger(score) || score < 0 || score > 10) {
      setError("Enter a whole number from 0 to 10.");
      return;
    }
    const humanNotes = window.prompt("Optional self-review notes", "");
    if (humanNotes === null) return;
    try {
      await saveHumanReview({
        answerId: feedback.answerId,
        humanScore: score,
        humanNotes,
      });
      setEvaluation(await getEvaluationDashboard());
    } catch (e) {
      setError(e.message);
    }
  }
  async function handleProfileSave(updatedName) {
    setLoading(true);
    setError(null);
    try {
      const updated = await updateProfile(updatedName);
      setProfile(updated);
      setName(updated.name);
      localStorage.setItem("interview_name", updated.name);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }
  async function logout() {
    try {
      await logoutRequest();
    } catch (e) {
      setError(e.message);
      return;
    }
    revision.current++;
    setHistory([]);
    setEvaluation(null);
    setProfile(null);
    setSessionId(null);
    window.history.replaceState({}, "", window.location.pathname);
    localStorage.removeItem("interview_token");
    localStorage.removeItem("interview_name");
    setStage("auth");
    setName("");
  }
  const answeredIds = new Set(Object.keys(feedbackByQuestion).map(Number));
  const currentQuestion = questions[currentIndex];
  const currentFeedback = currentQuestion
    ? feedbackByQuestion[currentQuestion.id]
    : null;
  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-row">
          <div>
            <div className="eyebrow">Adaptive AI coaching</div>
            <h1 className="app-title">Interview Prep Assistant</h1>
          </div>
          {name && stage !== "restoring" && (
            <div className="header-actions">
              <button
                className="link-button"
                disabled={loading}
                onClick={openProfile}
              >
                Profile
              </button>
              <button
                className="link-button"
                disabled={loading}
                onClick={logout}
              >
                Sign out
              </button>
            </div>
          )}
        </div>
        <p className="app-subtitle">
          Role-specific practice with transparent scoring and a focused next
          step.
        </p>
      </header>
      {error && <div className="error-banner">{error}</div>}
      {stage === "checking" && (
        <section className="card" role="status">
          Checking your secure session…
        </section>
      )}
      {stage === "restoring" && (
        <section className="card" role="status">
          Restoring interview…
        </section>
      )}
      {stage === "unavailable" && (
        <section className="card">
          <p>Could not reach your workspace.</p>
          <button
            className="primary"
            onClick={() => {
              setError(null);
              setStage("checking");
              setAttempt((n) => n + 1);
            }}
          >
            Retry
          </button>
        </section>
      )}
      {stage === "auth" && <AuthForm onSubmit={handleAuth} />}
      {stage === "profile" && profile && (
        <ProfilePanel
          profile={profile}
          onSave={handleProfileSave}
          onBack={exitInterview}
          saving={loading}
        />
      )}
      {stage === "setup" && (
        <>
          <SetupForm onStart={handleStart} loading={loading} />
          <section className="workspace-card">
            <h3>Your progress</h3>
            {progressLoading && <p role="status">Loading progress…</p>}
            {progressError && (
              <p role="alert">
                {progressError}{" "}
                <button className="link-button" onClick={loadWorkspace}>
                  Retry
                </button>
              </p>
            )}
            {!progressLoading && !progressError && (
              <div className="metrics">
                <span>
                  <b>{history[0]?.totalInterviews || 0}</b> interviews
                </span>
                <span>
                  <b>{evaluation?.reviewedAnswers || 0}</b> self-assessments
                </span>
                {evaluation?.meanAbsoluteError != null && (
                  <span>
                    <b>{evaluation.meanAbsoluteError}</b> score gap
                  </span>
                )}
              </div>
            )}
            {history.map((item) => (
              <div className="history-row" key={item.sessionId}>
                <span>
                  {item.targetRole}
                  <small className="history-meta">
                    {item.practiceMode} · {item.difficulty} ·{" "}
                    {new Date(item.createdAt).toLocaleDateString()}
                  </small>
                </span>
                <span>
                  {item.answered ? `${item.averageScore}/10 · ` : ""}
                  {item.answered}/{item.totalQuestions} answered
                  <button
                    className="link-button resume-button"
                    disabled={loading}
                    onClick={() => handleResume(item)}
                  >
                    {item.completed ? "View report" : "Resume"}
                  </button>
                </span>
                <div className="score-track">
                  <span
                    style={{
                      width: `${Math.min(100, item.averageScore * 10)}%`,
                    }}
                  />
                </div>
              </div>
            ))}
            {history.length < history[0]?.totalInterviews && (
              <button
                className="link-button"
                disabled={loading}
                onClick={showMore}
              >
                Show older interviews
              </button>
            )}
          </section>
        </>
      )}
      {stage === "interview" && currentQuestion && (
        <>
          <div className="interview-toolbar">
            <span>
              {sessionSettings.practiceMode} · {sessionSettings.difficulty}{" "}
              difficulty
            </span>
            <button
              className="link-button"
              disabled={loading}
              onClick={exitInterview}
            >
              Save and exit
            </button>
          </div>
          <CameraCoach
            ref={cameraCoachRef}
            onReport={setCameraReport}
            onPauseChange={setCameraPaused}
          />
          {cameraPaused && (
            <div className="interview-pause-banner" role="alert">
              <strong>Interview paused</strong>
              <p>
                More than one person was detected, or the camera cannot confirm
                that only one person is in view. The interview will resume when
                one person is clearly visible.
              </p>
            </div>
          )}
          <ProgressRail
            questions={questions}
            currentIndex={currentIndex}
            answeredIds={answeredIds}
            onNavigate={setCurrentIndex}
            disabled={cameraPaused}
          />
          <QuestionCard
            key={currentQuestion.id}
            question={currentQuestion}
            answerText={draftAnswers[currentQuestion.id] || ""}
            onAnswerChange={(value) =>
              setDraftAnswers((prev) => {
                const updated = { ...prev, [currentQuestion.id]: value };
                localStorage.setItem(
                  `interview_drafts_${sessionId}`,
                  JSON.stringify(updated),
                );
                return updated;
              })
            }
            onSubmit={handleSubmitAnswer}
            submitting={loading}
            paused={cameraPaused}
            feedback={currentFeedback}
            onNext={handleNext}
            isLast={
              currentIndex === questions.length - 1 &&
              !currentFeedback?.nextQuestion
            }
          />
        </>
      )}
      {stage === "summary" && summary && (
        <SummaryDashboard
          summary={summary}
          questions={questions}
          onRestart={handleRestart}
          onReview={handleReview}
          practiceMode={sessionSettings.practiceMode}
          difficulty={sessionSettings.difficulty}
          cameraReport={cameraReport}
        />
      )}
    </div>
  );
}
