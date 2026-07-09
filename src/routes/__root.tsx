import {
  HeadContent,
  Link,
  Scripts,
  createRootRoute,
  useRouterState,
} from '@tanstack/react-router'
import { TanStackRouterDevtoolsPanel } from '@tanstack/react-router-devtools'
import { TanStackDevtools } from '@tanstack/react-devtools'
import Footer from '../components/Footer'
import Header from '../components/Header'

import appCss from '../styles.css?url'

const SITE_DESCRIPTION =
  'Portfolio of Matt Calayo, designer & developer — a real-time WebGL fluid simulation you steer by scrolling, with headlines that dissolve into the flow.'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Matt Calayo — Designer & Developer' },
      { name: 'description', content: SITE_DESCRIPTION },
      { name: 'author', content: 'Matt Calayo' },
      { name: 'theme-color', content: '#071711' },
      { property: 'og:type', content: 'website' },
      { property: 'og:url', content: 'https://mattcalayo.com/' },
      { property: 'og:site_name', content: 'Matt Calayo' },
      { property: 'og:title', content: 'Matt Calayo — Designer & Developer' },
      { property: 'og:description', content: SITE_DESCRIPTION },
      { property: 'og:image', content: 'https://mattcalayo.com/og.png' },
      { property: 'og:image:width', content: '1200' },
      { property: 'og:image:height', content: '630' },
      {
        property: 'og:image:alt',
        content:
          'Matt Calayo — a dark forest-green WebGL fluid simulation with the name dissolving into the flow',
      },
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: 'Matt Calayo — Designer & Developer' },
      { name: 'twitter:description', content: SITE_DESCRIPTION },
      { name: 'twitter:image', content: 'https://mattcalayo.com/og.png' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
      { rel: 'icon', href: '/favicon.ico', sizes: '32x32' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png', sizes: '180x180' },
      { rel: 'manifest', href: '/manifest.json' },
      { rel: 'canonical', href: 'https://mattcalayo.com/' },
    ],
  }),
  shellComponent: RootDocument,
  notFoundComponent: NotFound,
})

function NotFound() {
  return (
    <main className="not-found">
      <p className="not-found-code">404 — Page not found</p>
      <h1 className="not-found-title">Nothing grows here.</h1>
      <Link to="/" className="not-found-link">
        Back to the homepage
      </Link>
    </main>
  )
}

function RootDocument({ children }: { children: React.ReactNode }) {
  // The landing route ships its own nav and work footer per the design.
  const isLanding = useRouterState({
    select: (state) => state.location.pathname === '/',
  })

  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="font-sans antialiased [overflow-wrap:anywhere] selection:bg-[rgba(143,215,165,0.24)]">
        {!isLanding && <Header />}
        {children}
        {!isLanding && <Footer />}
        <TanStackDevtools
          config={{
            position: 'bottom-right',
          }}
          plugins={[
            {
              name: 'Tanstack Router',
              render: <TanStackRouterDevtoolsPanel />,
            },
          ]}
        />
        <Scripts />
      </body>
    </html>
  )
}
