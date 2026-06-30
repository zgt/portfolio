export default function Footer() {
  const year = new Date().getFullYear()

  return (
    <footer className="site-footer">
      <div className="page-wrap footer-inner">
        <p>&copy; {year} Matt Calayo.</p>
        <p className="section-kicker">Built with TanStack Start, R3F, and Lenis</p>
      </div>
    </footer>
  )
}
