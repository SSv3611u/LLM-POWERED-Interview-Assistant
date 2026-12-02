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
  const [formError, setFormError] = useState('')
  const resumeBased = practiceMode === 'Resume Based'

  async function handleResumeUpload(event) {
    const file = event.target.files?.[0]
    if (!file) return
    setUploadError('')
    setFormError('')
    setResumeSummary('')
    setResumeFileName('')
    const extension = file.name.toLowerCase().split('.').pop()
    if (!['pdf', 'docx'].includes(extension)) {
      setUploadError('Choose a PDF or Word document (.docx). Save older .doc files as .docx first.')
      event.target.value = ''
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setUploadError('The résumé must be 5 MB or smaller.')
      event.target.value = ''
      return
    }
    setExtracting(true)
    try {
      const { text } = await extractResume(file)
      if (!text?.trim() || text.trim().length < 20) {
        setUploadError('We could not extract enough readable text from this résumé. Use a text-based PDF or DOCX file.')
        return
      }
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
    setFormError('')

    if (resumeBased && !resumeSummary.trim()) {
      setFormError('Upload and analyze a résumé to start a résumé-based interview.')
      return
    }
    if (!resumeBased && (!targetRole.trim() || !techStack.trim())) {
      setFormError('Enter a target role and at least one skill or technology to start this interview.')
      return
    }

    const sessionOptions = {
      resumeSummary: resumeSummary.trim() || null,
      numberOfQuestions: Number(numberOfQuestions),
      practiceMode,
      difficulty,
    }
    if (!resumeBased) {
      sessionOptions.targetRole = targetRole.trim()
      sessionOptions.techStack = techStack.trim()
    }
    onStart(sessionOptions)
  }

  return (
    <form className="card" onSubmit={handleSubmit}>
      <div className="field">
        <label htmlFor="practice-mode">Practice Mode</label>
        <select id="practice-mode" value={practiceMode} onChange={(e) => { setPracticeMode(e.target.value); setFormError('') }}>
          <option value="Mixed">Mixed interview</option>
          <option value="Technical">Technical</option>
          <option value="Behavioral">Behavioral</option>
          <option value="Rapid Fire">Rapid fire</option>
          <option value="Resume Based">Resume-based interview</option>
        </select>
        <div className="hint">{resumeBased ? 'Questions will be grounded in your résumé. You only need to upload your résumé for this mode.' : 'Target role and skills are required. Uploading a résumé is optional and can personalize questions.'}</div>
      </div>

      {!resumeBased && <>
        <div className="field">
          <label htmlFor="target-role">Target Role <span aria-hidden="true">*</span></label>
          <input
            id="target-role"
            type="text"
            placeholder="e.g. AI Engineer or Java Developer"
            value={targetRole}
            onChange={(e) => setTargetRole(e.target.value)}
            required
            minLength={2}
            maxLength={100}
            autoComplete="organization-title"
          />
        </div>

        <div className="field">
          <label htmlFor="tech-stack">Tech Stack / Skills <span aria-hidden="true">*</span></label>
          <input
            id="tech-stack"
            type="text"
            placeholder="e.g. Java, Spring Boot, React"
            value={techStack}
            onChange={(e) => setTechStack(e.target.value)}
            required
            maxLength={1000}
          />
        </div>
      </>}

      <div className="field">
        <label htmlFor="resume-upload">Upload Resume (PDF or Word){resumeBased ? <> <span aria-hidden="true">*</span></> : ' (optional)'}</label>
        <div className="hint">Your resume and interview answers are processed by Groq AI to generate questions and feedback. Speech recordings are sent for transcription. Avoid uploading sensitive personal details.</div>
        <div className="upload-row"><label className="file-button">{extracting ? 'Analyzing resume...' : resumeFileName ? 'Replace resume' : 'Choose resume file'}<input id="resume-upload" type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={handleResumeUpload} disabled={extracting} required={resumeBased && !resumeSummary} /></label></div>
        <div className="hint" role="status">{resumeFileName ? `${resumeFileName} analyzed. Questions will be based on its experience, projects, skills, and achievements.` : resumeBased ? 'Upload a text-based PDF or Word .docx résumé. Scanned image-only PDFs may not contain extractable text.' : 'Add a text-based PDF or Word .docx résumé if you want it to personalize your questions.'}</div>
        {uploadError && <div className="voice-status" role="alert">{uploadError}</div>}
      </div>

      {formError && <div className="error-banner" role="alert">{formError}</div>}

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
          disabled={loading || extracting || (resumeBased ? !resumeSummary.trim() : !targetRole.trim() || !techStack.trim())}
        >
          {extracting ? 'Finishing resume analysis...' : loading ? 'Generating Questions...' : 'Start Mock Interview'}
        </button>
      </div>
    </form>
  )
}
