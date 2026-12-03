import test from "node:test";
import assert from "node:assert/strict";
import pdfMake from "pdfmake/build/pdfmake.js";
import { sessionReport } from "../sessionReport.js";

test("PDF export preserves dashboard data for repeated downloads", async () => {
  const summary = {
    sessionId: 42,
    targetRole: "Engineer",
    averageScore: 8,
    questionsAnswered: 1,
    totalQuestions: 1,
    skillGaps: [],
    practicePlan: ["Review caching"],
    feedbackList: [
      {
        questionId: 1,
        score: 8,
        feedback: "Good explanation.",
        idealAnswerPoints: "Discuss expiry.",
        missingConcepts: ["Retries"],
      },
    ],
  };
  const original = structuredClone(summary);
  for (let i = 0; i < 2; i++) {
    const doc = sessionReport(
      summary,
      [{ id: 1, questionText: "Explain caching." }],
      "Mixed",
      "Adaptive",
    );
    const bytes = await new Promise((resolve) =>
      pdfMake.createPdf(doc).getBuffer(resolve),
    );
    assert.equal(bytes.slice(0, 5).toString(), "%PDF-");
    assert.deepEqual(summary, original);
  }
});
