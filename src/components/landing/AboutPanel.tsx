import type { CSSProperties, MouseEvent } from 'react'
import { useEffect, useRef } from 'react'
import { getLenis } from '../../lib/lenisBus'
import { registerFluidText, unregisterFluidText } from '../../lib/textState'

const SKILL_GROUPS = [
  { label: 'Frontend', items: 'React · TypeScript · Next.js · TanStack' },
  { label: '3D & Motion', items: 'Three.js · R3F · GSAP · Shaders' },
  { label: 'Backend', items: 'Node · tRPC · Drizzle · Postgres' },
  { label: 'Practice', items: 'Design systems · Fashion design · Pattern-making' },
] as const

const scrollToAnchor =
  (target: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    getLenis()?.scrollTo(target)
  }

export default function AboutPanel() {
  const ledeRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    const el = ledeRef.current
    if (!el) return
    registerFluidText({ id: 'about-lede', el })
    return () => unregisterFluidText('about-lede')
  }, [])

  return (
    <section className="panel panel-about" data-section="about" id="about">
      <div className="panel-sticky">
        <div className="about-body">
          <p className="about-lede" ref={ledeRef}>
            I build interfaces where design and engineering meet — precise,
            expressive, and a little bit alive. I'm also a self-taught
            fashion designer: I sew and pattern-make, and cutting real
            garments trained the eye for proportion, material, and detail I
            bring to the screen.
          </p>
          <p className="about-aside">
            Finished pieces — and custom commissions — live at{' '}
            <a href="#project-0" onClick={scrollToAnchor('#project-0')}>
              Calayo Clothing
            </a>
            .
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
