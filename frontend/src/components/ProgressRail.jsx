export default function ProgressRail({ questions, currentIndex, answeredIds, onNavigate }) {
  return (
    <div className="progress-rail">
      {questions.map((q, i) => {
        const isDone = answeredIds.has(q.id)
        const isActive = i === currentIndex
        const cls = isDone ? 'progress-dot done' : isActive ? 'progress-dot active' : 'progress-dot'
        return <button type="button" key={q.id} className={`${cls} navigable`} onClick={() => onNavigate(i)} aria-label={`Question ${i + 1}${isDone ? ', answered' : ''}`}>{i + 1}</button>
      })}
    </div>
  )
}
