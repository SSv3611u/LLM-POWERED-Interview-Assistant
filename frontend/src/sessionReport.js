import pdfMake from "pdfmake/build/pdfmake.js";
import fonts from "pdfmake/build/vfs_fonts.js";

pdfMake.addVirtualFileSystem(fonts);

const teal = "#08685F";
const muted = "#475C71";
const label = (text) => ({ text, style: "label", headlineLevel: 2 });
const title = (text) => ({ text, style: "heading", headlineLevel: 1 });

export function sessionReport(
  summary,
  questions,
  mode,
  difficulty,
  cameraReport = null,
  cameraTips = [],
) {
  const byId = new Map(questions.map((q) => [q.id, q]));
  const score = summary.averageScore.toFixed(1);
  const id = summary.sessionId;
  return {
    info: {
      title: "Interview report — " + summary.targetRole,
      author: "Interview Prep Assistant",
    },
    pageSize: "A4",
    pageMargins: [44, 55, 44, 56],
    defaultStyle: { fontSize: 10.5, lineHeight: 1.32, color: "#182E44" },
    styles: {
      heading: { fontSize: 17, bold: true, margin: [0, 18, 0, 5] },
      label: { color: teal, bold: true, margin: [0, 10, 0, 2] },
    },
    header: {
      text: "INTERVIEW PREP ASSISTANT",
      color: teal,
      bold: true,
      characterSpacing: 1.3,
      fontSize: 9,
      margin: [44, 25, 44, 0],
    },
    footer: (page, total) => ({
      columns: [
        "Session " + id,
        { text: page + " / " + total, alignment: "right" },
      ],
      margin: [44, 17, 44, 0],
      color: muted,
      fontSize: 9,
    }),
    pageBreakBefore: (node, following) =>
      Boolean(node.headlineLevel && !following.length),
    content: [
      { text: summary.targetRole, fontSize: 24, bold: true },
      {
        text:
          "Interview report   /   " +
          mode +
          " practice   /   " +
          difficulty +
          " difficulty",
        color: muted,
        margin: [0, 0, 0, 15],
      },
      {
        table: {
          widths: ["*", "*"],
          body: [
            [
              [
                { text: "Average score" },
                {
                  text: score + " / 10",
                  fontSize: 19,
                  bold: true,
                  color: teal,
                },
              ],
              [
                { text: "Questions answered" },
                {
                  text:
                    summary.questionsAnswered + " / " + summary.totalQuestions,
                  fontSize: 19,
                  bold: true,
                  color: teal,
                },
              ],
            ],
          ],
        },
        layout: {
          hLineWidth: () => 0,
          vLineWidth: () => 0,
          fillColor: () => "#E8F5F2",
          paddingLeft: () => 14,
          paddingTop: () => 10,
          paddingBottom: () => 7,
        },
      },
      ...(summary.skillGaps.length
        ? [
            title("Skills to review"),
            ...summary.skillGaps.flatMap((g) => [
              label(
                g.skill +
                  "   ·   " +
                  g.averageScore +
                  "/10   ·   " +
                  g.priority +
                  " priority",
              ),
              g.recommendation,
            ]),
          ]
        : []),
      ...(summary.practicePlan.length
        ? [title("Practice plan"), { ol: [...summary.practicePlan] }]
        : []),
      ...(cameraReport
        ? [
            title("Camera practice review"),
            {
              text: "Observable camera samples for personal practice only. This does not measure confidence, honesty, emotions, or suitability.",
              color: muted,
            },
            {
              ul: [
                "In frame: " + (cameraReport.visiblePercent ?? "N/A") + "%",
                "Centered: " + (cameraReport.centeredPercent ?? "N/A") + "%",
                "Upright posture: " +
                  (cameraReport.uprightPercent ?? "N/A") +
                  "%",
                "Shoulders level: " +
                  (cameraReport.levelShouldersPercent ?? "N/A") +
                  "%",
                "Facing camera: " +
                  (cameraReport.facingCameraPercent ?? "N/A") +
                  "%",
              ],
            },
            ...(cameraTips.length
              ? [label("Practice suggestions"), { ul: [...cameraTips] }]
              : []),
          ]
        : []),
      ...summary.feedbackList.flatMap((f, index) => {
        const q = byId.get(f.questionId);
        const rubric = Object.entries(f.rubric || {})
          .map(
            ([key, value]) =>
              key[0].toUpperCase() + key.slice(1) + " " + value + "/10",
          )
          .join("   ·   ");
        return [
          {
            ...title("Question " + (index + 1) + "   ·   " + f.score + "/10"),
          },
          {
            text: [q?.category, q?.difficulty].filter(Boolean).join("   /   "),
            color: muted,
            fontSize: 9,
          },
          {
            text: q?.questionText || "",
            bold: true,
            fontSize: 12,
            margin: [0, 5, 0, 4],
          },
          ...(rubric ? [{ text: rubric, color: muted, fontSize: 9 }] : []),
          label("Feedback"),
          f.feedback || "No feedback recorded.",
          ...(f.idealAnswerPoints
            ? [label("Ideal answer points"), f.idealAnswerPoints]
            : []),
          ...(f.missingConcepts?.length
            ? [label("Concepts to revisit"), { ul: [...f.missingConcepts] }]
            : []),
        ];
      }),
    ],
  };
}

export function downloadReport(
  summary,
  questions,
  mode,
  difficulty,
  cameraReport,
  cameraTips,
) {
  const report = sessionReport(
    summary,
    questions,
    mode,
    difficulty,
    cameraReport,
    cameraTips,
  );
  return new Promise((resolve) => {
    pdfMake
      .createPdf(report)
      .download("interview-report-" + summary.sessionId + ".pdf", resolve);
  });
}
