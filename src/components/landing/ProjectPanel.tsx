import { useEffect, useRef } from 'react'
import { registerMedia, unregisterMedia } from '../../lib/mediaState'
import { registerFluidText, unregisterFluidText } from '../../lib/textState'

export type ProjectEntry = {
  title: string
  meta: string
  desc: string
  href: string
  /** Homepage screenshots, front-of-stack first. */
  images?: string[]
}

export default function ProjectPanel({
  index,
  project,
}: {
  index: number
  project: ProjectEntry
}) {
  const mediaRef = useRef<HTMLDivElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const el = mediaRef.current
    if (!el) return
    registerMedia({ index, el, title: project.title, images: project.images })
    return () => unregisterMedia(index)
  }, [index, project.title, project.images])

  useEffect(() => {
    const el = titleRef.current
    if (!el) return
    const id = `project-title-${index}`
    registerFluidText({ id, el })
    return () => unregisterFluidText(id)
  }, [index])

  return (
    <section
      className="panel panel-project"
      data-section={`project-${index}`}
      id={`project-${index}`}
    >
      <div className="panel-sticky">
        <div className="project-body">
          <div className="project-media" ref={mediaRef} aria-hidden="true" />
          <p className="project-index">{String(index + 1).padStart(2, '0')}</p>
          <h2 className="project-title" ref={titleRef}>
            {project.title}
          </h2>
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
