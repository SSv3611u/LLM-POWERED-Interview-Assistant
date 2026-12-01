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
    return detail.message || detail.error || "The request could not be completed.";
  }
  return `Request failed (${status})`;
}

async function handle(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(errorMessage(body, res.status));
  return body;
}
async function request(path, options = {}) {
  const requestOptions = { ...options, credentials: "include", headers: { ...options.headers } };
  const response = await fetch(`${API_ROOT}${path}`, requestOptions);
  const isAuthRequest = path.startsWith("/api/auth/");
  if (response.status === 401 && !isAuthRequest) {
    const refreshed = await fetch(`${API_ROOT}/api/auth/refresh`, { method: "POST", credentials: "include" });
    if (refreshed.ok) return handle(await fetch(`${API_ROOT}${path}`, requestOptions));
  }
  return handle(response);
}
export const register = (data) => request("/api/auth/register", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
export const login = (data) => request("/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
export const logout = () => request("/api/auth/logout", { method: "POST" });
export const createSession = (data) => request("/api/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
export const getQuestions = (id) => request(`/api/sessions/${id}/questions`);
export const getResumePoint = (id) => request(`/api/sessions/${id}/resume`);
export const submitAnswer = (sessionId, questionId, answerText) => request(`/api/sessions/${sessionId}/questions/${questionId}/answers`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answerText }) });
export const getSummary = (id) => request(`/api/sessions/${id}/summary`);
export const getHistory = () => request("/api/sessions");
export const getEvaluationDashboard = () => request("/api/evaluations/dashboard");
export const getProfile = () => request("/api/profile");
export const updateProfile = (name) => request("/api/profile", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
export const saveHumanReview = (data) => request("/api/evaluations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
export async function extractResume(file) {
  const form = new FormData(); form.append("file", file);
  return request("/api/resume/extract", { method: "POST", body: form });
}
export async function transcribeSpeech(blob) {
  const form = new FormData()
  form.append('file', blob, 'answer.webm')
  return request('/api/speech/transcribe', { method: 'POST', body: form })
}
