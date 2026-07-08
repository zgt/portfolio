export type ProjectEntry = {
  title: string
  meta: string
  desc: string
  href: string
}

export default function ProjectPanel({
  index,
  project,
}: {
  index: number
  project: ProjectEntry
}) {
  return (
    <section
      className="panel panel-project"
      data-section={`project-${index}`}
      id={`project-${index}`}
    >
      <div className="panel-sticky">
        <div className="project-body">
          <p className="project-index">{String(index + 1).padStart(2, '0')}</p>
          <h2 className="project-title">{project.title}</h2>
          <p className="project-meta">{project.meta}</p>
          <p className="project-desc">{project.desc}</p>
          <a className="project-link" href={project.href}>
            View project <span className="project-arrow">↗</span>
          </a>
        </div>
      </div>
    </section>
  )
}
