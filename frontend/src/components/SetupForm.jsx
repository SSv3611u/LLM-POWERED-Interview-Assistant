import { useState } from 'react'
import { extractResume } from '../api/interviewApi.js'

export default function SetupForm({ onStart, loading }) {
  const [targetRole, setTargetRole] = useState('')
  const [techStack, setTechStack] = useState('')
  const [resumeSummary, setResumeSummary] = useState('')
  const [resumeFileName, setResumeFileName] = useState('')
  const [numberOfQuestions, setNumberOfQuestions] = useState(5)
  const [practiceMode, setPracticeMode] = useState('Mixed')
  const [difficulty, setDifficulty] = useState('Adaptive')
  const [extracting, setExtracting] = useState(false)
  const [uploadError, setUploadError] = useState('')

  async function handleResumeUpload(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setUploadError('')
    setResumeSummary('')
    setResumeFileName('')
    const extension = file.name.toLowerCase().split('.').pop()
    if (!['pdf', 'docx'].includes(extension)) {
      setUploadError('Choose a PDF or Word document (.docx). Save older .doc files as .docx first.')
      event.target.value = ''
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setUploadError('The PDF must be 5 MB or smaller.')
      event.target.value = ''
      return
    }
    setExtracting(true)
    try {
      const { text } = await extractResume(file)
      setResumeSummary(text)
      setResumeFileName(file.name)
    } catch (error) {
      setUploadError(error.message || 'Could not read this resume. Upload a valid, text-based PDF or Word document (.docx).')
    } finally {
      setExtracting(false)
      event.target.value = ''
    }
  }

  function handleSubmit(e) {
    e.preventDefault()

    const sessionOptions = {
      resumeSummary,
      numberOfQuestions: Number(numberOfQuestions),
      practiceMode,
      difficulty,
    }
    if (targetRole.trim()) sessionOptions.targetRole = targetRole.trim()
    if (techStack.trim()) sessionOptions.techStack = techStack.trim()
    onStart(sessionOptions)
  }

  return (
    <form className="card" onSubmit={handleSubmit}>
      <div className="field">
        <label htmlFor="target-role">Target Role (optional)</label>
        <input
          id="target-role"
          type="text"
          placeholder="e.g. AI Engineer or Java Developer"
          value={targetRole}
          onChange={(e) => setTargetRole(e.target.value)}
        />
      </div>

      <div className="field">
        <label htmlFor="tech-stack">Tech Stack / Skills (optional)</label>
        <input
          id="tech-stack"
          type="text"
          placeholder="e.g. Java, Spring Boot, React"
          value={techStack}
          onChange={(e) => setTechStack(e.target.value)}
        />
        <div className="hint">Leave these blank to let the interview focus on your uploaded resume.</div>
      </div>

      <div className="field">
        <label htmlFor="resume-upload">Upload Resume (PDF or Word) <span aria-hidden="true">*</span></label>
        <div className="hint">Your resume and interview answers are processed by Groq AI to generate questions and feedback. Speech recordings are sent for transcription. Avoid uploading sensitive personal details.</div>
        <div className="upload-row"><label className="file-button">{extracting ? 'Analyzing resume...' : resumeFileName ? 'Replace resume' : 'Choose resume file'}<input id="resume-upload" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={handleResumeUpload} disabled={extracting} required={!resumeSummary} /></label></div>
        <div className="hint" role="status">{resumeFileName ? `${resumeFileName} analyzed. Questions will be based on its experience, projects, skills, and achievements.` : 'Upload a text-based PDF or Word .docx resume to start. Scanned image-only PDFs may not contain extractable text.'}</div>
        {uploadError && <div className="voice-status" role="alert">{uploadError}</div>}
      </div>

      <div className="field">
        <label>Practice Mode</label>
        <select value={practiceMode} onChange={(e) => setPracticeMode(e.target.value)}>
          <option value="Mixed">Mixed interview</option><option value="Technical">Technical</option><option value="Behavioral">Behavioral</option><option value="Rapid Fire">Rapid fire</option>
        </select>
      </div>

      <div className="field">
        <label>Question Difficulty</label>
        <select value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
          <option value="Adaptive">Adaptive</option><option value="Easy">Easy</option><option value="Medium">Medium</option><option value="Hard">Hard</option>
        </select>
        <div className="hint">Adaptive difficulty adjusts based on your answers.</div>
      </div>

      <div className="field">
        <label>Number of Questions</label>

        <input
          type="number"
          min="3"
          max="15"
          value={numberOfQuestions}
          onChange={(e) => setNumberOfQuestions(e.target.value)}
        />
      </div>

      <div className="actions-row">
        <button
          className="primary"
          type="submit"
          disabled={loading || extracting || !resumeSummary.trim()}
        >
          {extracting ? 'Finishing resume analysis...' : loading ? 'Generating Questions...' : 'Start Mock Interview'}
        </button>
      </div>
    </form>
  )
}
