import { useEffect, useRef, useState } from 'react'
import { transcribeSpeech } from '../api/interviewApi.js'

export default function QuestionCard({
  question,
  onSubmit,
  submitting,
  feedback,
  onNext,
  isLast,
  answerText,
  onAnswerChange,
  paused = false,
}) {
  const recorderRef = useRef(null)
  const chunksRef = useRef([])
  const peakLevelRef = useRef(0)
  const meterTimerRef = useRef(null)
  const answerTextRef = useRef(answerText)
  const [isListening, setIsListening] = useState(false)
  const [voiceMessage, setVoiceMessage] = useState('')
  const [recordingUrl, setRecordingUrl] = useState('')
  const [microphones, setMicrophones] = useState([])
  const [microphoneId, setMicrophoneId] = useState('')
  answerTextRef.current = answerText

  useEffect(() => () => {
    const recorder = recorderRef.current
    recorderRef.current = null
    if (recorder?.state === 'recording') recorder.stop()
    clearInterval(meterTimerRef.current)
  }, [])
  useEffect(() => () => { if (recordingUrl) URL.revokeObjectURL(recordingUrl) }, [recordingUrl])
  useEffect(() => {
    if (paused && recorderRef.current?.state === 'recording') {
      recorderRef.current.stop()
      setVoiceMessage('Dictation stopped because the interview is paused.')
    }
  }, [paused])

  async function toggleVoiceInput() {
    setVoiceMessage('')

    if (recorderRef.current?.state === 'recording') {
      recorderRef.current.stop()
      return
    }

    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setVoiceMessage('Audio recording is not supported in this browser. Try a recent Chrome or Edge browser, or type your answer.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: microphoneId ? { deviceId: { exact: microphoneId } } : true })
      const devices = await navigator.mediaDevices.enumerateDevices()
      const inputs = devices.filter(device => device.kind === 'audioinput')
      setMicrophones(inputs)
      const activeDevice = stream.getAudioTracks()[0]?.getSettings()?.deviceId
      if (!microphoneId && activeDevice) setMicrophoneId(activeDevice)
      const recorder = new MediaRecorder(stream)
      chunksRef.current = []
      peakLevelRef.current = 0
      const audioContext = new AudioContext()
      const analyser = audioContext.createAnalyser()
      const source = audioContext.createMediaStreamSource(stream)
      source.connect(analyser)
      analyser.fftSize = 1024
      const samples = new Uint8Array(analyser.fftSize)
      meterTimerRef.current = setInterval(() => {
        analyser.getByteTimeDomainData(samples)
        let energy = 0
        for (const sample of samples) { const value = (sample - 128) / 128; energy += value * value }
        peakLevelRef.current = Math.max(peakLevelRef.current, Math.sqrt(energy / samples.length))
      }, 100)
      recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data) }
      recorder.onerror = () => { setVoiceMessage('Recording failed. Check your microphone and try again.'); setIsListening(false); stream.getTracks().forEach(track => track.stop()) }
      recorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop())
        clearInterval(meterTimerRef.current)
        audioContext.close()
        if (recorderRef.current !== recorder) return
        setIsListening(false)
        if (!chunksRef.current.length) return
        const recording = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        setRecordingUrl(URL.createObjectURL(recording))
        if (peakLevelRef.current < 0.008) { setVoiceMessage('The selected microphone captured almost no sound. Choose another microphone and try again.'); return }
        setVoiceMessage('Transcribing…')
        try {
          const { text } = await transcribeSpeech(recording)
          if (!text?.trim()) { setVoiceMessage('No clear speech was detected. Check the selected microphone and try speaking closer to it.'); return }
          if (/^(thank you[.!\s]*)+$/i.test(text.trim())) {
            setVoiceMessage('Only “thank you” was detected. Check that the correct microphone is selected and try speaking your full answer again.')
            return
          }
          const current = answerTextRef.current
          const updated = `${current.trimEnd()}${current.trim() ? ' ' : ''}${text.trim()}`
          answerTextRef.current = updated
          onAnswerChange(updated)
          setVoiceMessage('Transcription added to your answer.')
        } catch (error) { setVoiceMessage(error.message || 'Transcription failed. Type your answer and try again.') }
      }
      recorderRef.current = recorder
      recorder.start(250)
      setIsListening(true)
    } catch (error) {
      setVoiceMessage(error.name === 'NotAllowedError' ? 'Microphone access was denied. Allow microphone access to dictate.' : 'Could not access the microphone. Check its connection and permissions.')
    }
  }

  function handleSubmit(e) {
    e.preventDefault()

    if (paused || !answerText.trim()) return

    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    onSubmit(answerText)
  }

  return (
    <div className="card">
      <div className="category-tag">{question.category}</div>
      <div className="question-difficulty">{question.difficulty} difficulty</div>

      <div className="question-text">
        {question.questionText}
      </div>

      {!feedback && (
        <form onSubmit={handleSubmit}>
          <div className="field">
            <label>Your Answer</label>

            <textarea
              value={answerText}
              onChange={(e) => onAnswerChange(e.target.value)}
              placeholder="Type your answer here..."
              required
              disabled={paused}
            />
            <div className="voice-answer-controls">
              <button className="ghost voice-button" type="button" onClick={toggleVoiceInput} disabled={submitting || paused} aria-pressed={isListening}>
                {isListening ? 'Stop dictation' : '🎙 Dictate answer'}
              </button>
              {microphones.length > 1 && <select aria-label="Microphone" value={microphoneId} onChange={event => setMicrophoneId(event.target.value)} disabled={isListening || paused}><option value="">Default microphone</option>{microphones.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>)}</select>}
              <span className="voice-status" aria-live="polite">{isListening ? 'Listening… Speak your answer, then stop dictation.' : voiceMessage}</span>
            </div>
            {recordingUrl && <div className="answer-playback"><label htmlFor="answer-playback">Play back your recording</label><audio id="answer-playback" controls preload="metadata" src={recordingUrl} onError={() => setVoiceMessage('This recording could not be played. Try recording again or use another browser.')}>Audio playback is not supported in this browser.</audio></div>}
          </div>

          <div className="actions-row">
            <button
              className="primary"
              type="submit"
              disabled={submitting || paused}
            >
              {submitting
                ? 'Evaluating...'
                : 'Submit Answer'}
            </button>
          </div>
        </form>
      )}

      {feedback && (
        <div className="feedback-panel">
          <div className="score-badge">
            {feedback.score} / 10
          </div>

          <div className="rubric-grid">
            {Object.entries(feedback.rubric || {}).map(([name, score]) => <div key={name}><span>{name}</span><strong>{score}/10</strong></div>)}
          </div>

          <div className="feedback-text">
            {feedback.feedback}
          </div>

          <div className="ideal-points">
            <strong>Ideal answer points</strong><br />{feedback.idealAnswerPoints}
          </div>
          {feedback.missingConcepts?.length > 0 && <div className="missing"><strong>Focus next:</strong> {feedback.missingConcepts.join(', ')}</div>}

          <div className="actions-row">
            <button
              className="primary"
              disabled={paused}
              onClick={onNext}
            >
              {isLast
                ? 'See Summary'
                : 'Next Question'}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
