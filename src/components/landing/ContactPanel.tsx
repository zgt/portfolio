export default function ContactPanel() {
  return (
    <section className="panel panel-contact" data-section="contact" id="contact">
      <div className="panel-sticky">
        <div className="contact-body">
          <p className="contact-kicker">Have something in mind?</p>
          <a className="contact-mail" href="mailto:matt@mattcalayo.com">
            matt@mattcalayo.com
          </a>
          <div className="contact-socials">
            <a href="https://github.com/mattcalayo" rel="noreferrer" target="_blank">
              GitHub
            </a>
            <a href="https://www.linkedin.com/in/mattcalayo" rel="noreferrer" target="_blank">
              LinkedIn
            </a>
          </div>
          <p className="contact-colophon">
            © 2026 Matt Calayo — React, Three.js &amp; GSAP
          </p>
        </div>
      </div>
    </section>
  )
}
