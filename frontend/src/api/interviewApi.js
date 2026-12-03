const API_ROOT = "";

function errorMessage(body, status) {
  const detail = body?.error ?? body?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((item) => item?.msg || item?.message || "Invalid request")
      .filter(Boolean)
      .join(". ");
  }
  if (detail && typeof detail === "object") {
    return (
      detail.message || detail.error || "The request could not be completed."
    );
  }
  return `Request failed (${status})`;
}

async function handle(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok)
    throw Object.assign(new Error(errorMessage(body, res.status)), {
      status: res.status,
    });
  return body;
}
let refreshPending;
let generation = 0;
let identityPending;

async function send(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.method ? 100000 : 30000,
  );
  try {
    const response = await fetch(API_ROOT + path, {
      ...options,
      credentials: "include",
      signal: controller.signal,
    });
    return await handle(response);
  } catch (error) {
    if (controller.signal.aborted)
      throw new Error(
        "The server took too long. Check your progress before retrying.",
      );
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function request(path, options = {}) {
  const started = generation;
  try {
    return await send(path, options);
  } catch (error) {
    if (
      error.status !== 401 ||
      (path.startsWith("/api/auth/") && path !== "/api/auth/me")
    )
      throw error;
    if (started === generation) {
      refreshPending ??= send("/api/auth/refresh", { method: "POST" })
        .then((identity) => {
          generation++;
          return identity;
        })
        .finally(() => {
          refreshPending = undefined;
        });
      const identity = await refreshPending;
      if (path === "/api/auth/me") return identity;
    }
    return send(path, options);
  }
}

export function getIdentity() {
  identityPending ??= request("/api/auth/me").finally(() => {
    identityPending = undefined;
  });
  return identityPending;
}
export const getState = (id) => request(`/api/sessions/${id}/state`);
export const register = (data) =>
  request("/api/auth/register", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
export const login = (data) =>
  request("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
export const logout = () => request("/api/auth/logout", { method: "POST" });
export const createSession = (data) =>
  request("/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
export const getQuestions = (id) => request(`/api/sessions/${id}/questions`);
export const getResumePoint = (id) => request(`/api/sessions/${id}/resume`);
export const submitAnswer = (sessionId, questionId, answerText) =>
  request(`/api/sessions/${sessionId}/questions/${questionId}/answers`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ answerText }),
  });
export const getSummary = (id) => request(`/api/sessions/${id}/summary`);
export const getHistory = (offset = 0) =>
  request(`/api/sessions?limit=5&offset=${offset}`);
export const getEvaluationDashboard = () =>
  request("/api/evaluations/dashboard");
export const getProfile = () => request("/api/profile");
export const updateProfile = (name) =>
  request("/api/profile", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
export const saveHumanReview = (data) =>
  request("/api/evaluations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
export async function extractResume(file) {
  const form = new FormData();
  form.append("file", file);
  return request("/api/resume/extract", { method: "POST", body: form });
}
export async function transcribeSpeech(blob) {
  const form = new FormData();
  form.append("file", blob, "answer.webm");
  return request("/api/speech/transcribe", { method: "POST", body: form });
}

export const authOptions = () => request("/api/auth/options");
function postAuth(path, data) {
  return request("/api/auth/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}
export const requestCode = (data) => postAuth("code", data);
export const resetPassword = (data) => postAuth("reset", data);
