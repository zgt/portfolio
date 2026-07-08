import type { CSSProperties } from 'react'

const SKILL_GROUPS = [
  { label: 'Frontend', items: 'React · TypeScript · Next.js · TanStack' },
  { label: '3D & Motion', items: 'Three.js · R3F · GSAP · Shaders' },
  { label: 'Backend', items: 'Node · tRPC · Drizzle · Postgres' },
  { label: 'Practice', items: 'Design systems · Prototyping · Testing' },
] as const

export default function AboutPanel() {
  return (
    <section className="panel panel-about" data-section="about" id="about">
      <div className="panel-sticky">
        <div className="about-body">
          <p className="about-lede">
            I build interfaces where design and engineering meet — precise,
            expressive, and a little bit alive.
          </p>
          <dl className="about-skills">
            {SKILL_GROUPS.map((group, i) => (
              <div
                className="about-skill-row"
                style={{ '--i': i } as CSSProperties}
                key={group.label}
              >
                <dt>{group.label}</dt>
                <dd>{group.items}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  )
}
