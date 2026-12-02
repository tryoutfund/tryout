import Link from 'next/link'
import { Mark } from '@/components/mark'
import { Header } from '@/components/header'
import { Footer } from '@/components/footer'

export default function NotFound() {
  return (
    <>
    <Header />
    <main id="main">
    <section className="border-b border-ink grid-paper">
      <div className="wrap flex min-h-[70vh] flex-col items-start justify-center py-24">
        <Mark size={88} />
        <p className="tag mt-8">&lt;404&gt; Off the board &lt;/404&gt;</p>
        <h1 className="mt-4 text-[clamp(52px,8vw,96px)] display">
          This page
          <br />
          <span className="text-blue">got stopped out</span>
        </h1>
        <Link href="/" className="mt-10 inline-flex h-[52px] items-center bg-ink px-5 text-[17px] text-white hover:bg-blue">
          Back to the board
        </Link>
      </div>
    </section>
    </main>
    <Footer />
    </>
  )
}
